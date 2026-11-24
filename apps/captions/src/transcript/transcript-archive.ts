/**
 * Local transcript archive (C-7, C-8). Runs in the service worker, which owns persistence; the
 * side panel is a view and receives `ArchiveView` snapshots and on-demand `OpenedTranscript`s.
 *
 * Saving
 * - The coordinator reports session start, every applied transcript change and session end
 *   (`TranscriptSink`). Only a change of finalized captions or gaps schedules a save; provisional
 *   text is never written (C-7) and audio never reaches this module.
 * - Saves are coalesced: the first finalized change starts a `ARCHIVE_SAVE_DELAY_MS` timer and
 *   later changes join it, so a finalized caption is written at most that long after it arrives,
 *   even during continuous speech. Session end (Stop, failure, reconnect exhaustion, tab close,
 *   capture end) cancels the timer and writes immediately.
 * - Each save converts the full session with `toAccessibleDocument`, passing the previously
 *   saved version as `previous`, so the document ID, `createdAt` and every finalized block ID stay
 *   stable. All storage work runs in one queue, so saves, reads and bookmark changes never
 *   interleave.
 * - A failed save becomes a typed `saveIssue` in the archive view. Capture continues and the
 *   next finalized change retries.
 *
 * Restore
 * - `initialize` lists saved documents. A session marker left by a service worker that stopped
 *   during capture turns that document into `interrupted`: the capture itself is gone, and the
 *   panel says that captions after the last saved block were not kept.
 *
 * Media time (Task 12): the coordinator reports the session's media timeline (`mediaChanged`). A
 * timeline change schedules a save like a finalized change, and each save maps every finalized
 * caption again, so a caption whose range turned out to span a pause becomes unmapped
 * (`sourceType: "transcript"`) while keeping its block ID and bookmarks.
 *
 * Export to Reader (Task 13): `exportTranscript` flushes the active session, then builds a core
 * transfer bundle from the same document `open` returns (see `transcript-export.ts`).
 *
 * Bookmarks: only `caption` blocks already in the saved document can be bookmarked. Provisional
 * text has no block, and gap blocks describe missing audio, so both are refused (C-8).
 *
 * Source URL and title (privacy decision): the source URL is the captured tab's http(s) URL
 * without query, fragment or credentials (activeTab exposes it after the toolbar click). When
 * the URL is unavailable or not http(s), `PLACEHOLDER_SOURCE_URL` (reserved `.invalid` domain,
 * RFC 6761) keeps the document valid without inventing a source. The title is
 * "Captions — <tab title, at most 80 characters> — <UTC start time>".
 */
import { createBookmark, type AccessibleDocument, type Clock, type DocumentResult } from "@accessibility/core";
import type { BookmarkRepository, DocumentRepository, RepositoryError } from "@accessibility/browser";
import type { CoordinatorClock, TranscriptSink } from "../session/session-coordinator";
import {
  EXPORT_FAILURES,
  MAX_LISTED_SESSIONS,
  type ExportFailure,
  type ArchiveFailure,
  type ArchiveIssue,
  type ArchiveView,
  type OpenedTranscript,
  type SavedSessionStatus,
  type SavedSessionSummary,
} from "./archive-view";
import { EMPTY_SESSION_MARKERS, type SessionMarkers, type SessionMarkerStore } from "./session-markers";
import { toAccessibleDocument, transcriptDocumentId, type TimeRange, type TranscriptState } from "./transcript-reducer";
import { mapCaptureRange, type MediaTimeline } from "../media/time-mapping";
import { buildTransferExport, type TransferExport } from "./transcript-export";

export const ARCHIVE_SAVE_DELAY_MS = 1_000;
export const PLACEHOLDER_SOURCE_URL = "https://captions.invalid/unknown-source";
const MAX_TITLE_PAGE_LENGTH = 80;

export interface CapturedTabInfo {
  readonly url?: string | undefined;
  readonly title?: string | undefined;
}

export interface TranscriptArchivePorts {
  readonly documents: DocumentRepository;
  readonly bookmarks: BookmarkRepository;
  readonly markers: SessionMarkerStore;
  readonly timers: CoordinatorClock;
  readonly clock: Clock;
  readonly newBookmarkId: () => string;
  /** URL and title of the captured tab, as far as the browser exposes them. */
  readonly describeTab: (tabId: number) => Promise<CapturedTabInfo>;
  readonly publish: (view: ArchiveView) => void;
  /** Local diagnostics: codes and counts only, never transcript text. */
  readonly report: (error: unknown) => void;
}

export interface TranscriptArchiveOptions {
  readonly saveDelayMs?: number;
}

export type ArchiveResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: ArchiveFailure };

export type ExportResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: ExportFailure };

function isExportFailure(failure: ArchiveFailure): failure is ExportFailure & ArchiveFailure {
  return (EXPORT_FAILURES as readonly string[]).includes(failure);
}

interface DocumentMeta {
  readonly title: string;
  readonly sourceUrl: string;
}

interface StoredSummary {
  readonly documentId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly captionCount: number;
  readonly gapCount: number;
  readonly lastEndSeconds: number;
}

/** Mutable bookkeeping of the session being saved; owned by the archive only. */
interface ActiveSession {
  readonly sessionId: string;
  readonly documentId: string;
  readonly meta: Promise<DocumentMeta>;
  latest: TranscriptState | null;
  savedState: TranscriptState | null;
  media: MediaTimeline | null;
  savedMedia: MediaTimeline | null;
  saved: AccessibleDocument | null;
  timer: unknown;
  markerWritten: boolean;
  ended: boolean;
}

export class TranscriptArchive implements TranscriptSink {
  readonly #ports: TranscriptArchivePorts;
  readonly #saveDelayMs: number;
  #queue: Promise<void> = Promise.resolve();
  #active: ActiveSession | null = null;
  #markers: SessionMarkers = EMPTY_SESSION_MARKERS;
  readonly #summaries = new Map<string, StoredSummary>();
  #saveIssue: ArchiveIssue | null = null;
  #listIssue: ArchiveIssue | null = null;

  constructor(ports: TranscriptArchivePorts, options: TranscriptArchiveOptions = {}) {
    this.#ports = ports;
    this.#saveDelayMs = options.saveDelayMs ?? ARCHIVE_SAVE_DELAY_MS;
  }

  get view(): ArchiveView {
    const sessions = [...this.#summaries.values()]
      .sort((a, b) => compareDesc(a.updatedAt, b.updatedAt) || compareDesc(a.documentId, b.documentId))
      .map((summary): SavedSessionSummary => ({ ...summary, status: this.#status(summary.documentId) }));
    return {
      sessions: sessions.slice(0, MAX_LISTED_SESSIONS),
      omittedSessionCount: Math.max(0, sessions.length - MAX_LISTED_SESSIONS),
      saveIssue: this.#saveIssue,
      listIssue: this.#listIssue,
    };
  }

  /** Loads saved sessions and marks a session left active by a previous service worker as interrupted. */
  initialize(): Promise<void> {
    return this.#enqueue(async () => {
      let markers = EMPTY_SESSION_MARKERS;
      try {
        const read = await this.#ports.markers.read();
        if (read.repaired) this.#ports.report(new Error("Saved transcript session markers were invalid and were reset."));
        markers = read.markers;
      } catch (error: unknown) {
        this.#ports.report(error);
      }
      this.#markers = markers;
      if (markers.active !== null) {
        await this.#writeMarkers({ active: null, interrupted: unique([...markers.interrupted, markers.active]) });
      }
      const listed = await this.#ports.documents.list();
      if (!listed.ok) {
        this.#listIssue = toIssue(listed.error);
        this.#ports.report(new Error(`Saved transcripts could not be listed (${listed.error.code}).`));
        this.#publish();
        return;
      }
      this.#listIssue = null;
      for (const document of listed.value) this.#summaries.set(document.id, summarize(document));
      const kept = this.#markers.interrupted.filter((id) => this.#summaries.has(id));
      if (kept.length !== this.#markers.interrupted.length) await this.#writeMarkers({ ...this.#markers, interrupted: kept });
      this.#publish();
    });
  }

  // ---- TranscriptSink ---------------------------------------------------------------------

  sessionStarted(sessionId: string, tabId: number): void {
    const previous = this.#active;
    if (previous !== null && !previous.ended) this.sessionEnded(previous.sessionId, null);
    const startedAt = this.#ports.clock.now();
    const meta = this.#ports
      .describeTab(tabId)
      .catch((error: unknown): CapturedTabInfo => {
        this.#ports.report(error);
        return {};
      })
      .then((info) => documentMeta(info, startedAt));
    this.#active = {
      sessionId,
      documentId: transcriptDocumentId(sessionId),
      meta,
      latest: null,
      savedState: null,
      media: null,
      savedMedia: null,
      saved: null,
      timer: null,
      markerWritten: false,
      ended: false,
    };
  }

  transcriptChanged(state: TranscriptState): void {
    const active = this.#active;
    if (active === null || active.ended || state.sessionId !== active.sessionId) return;
    const previous = active.latest;
    active.latest = state;
    const changed = previous === null ? state.finals.length > 0 || state.gaps.length > 0 : finalizedChanged(previous, state);
    if (changed) this.#scheduleSave(active);
  }

  mediaChanged(sessionId: string, timeline: MediaTimeline | null): void {
    const active = this.#active;
    if (active === null || active.ended || active.sessionId !== sessionId || active.media === timeline) return;
    active.media = timeline;
    const latest = active.latest;
    if (latest !== null && (latest.finals.length > 0 || latest.gaps.length > 0)) this.#scheduleSave(active);
  }

  #scheduleSave(active: ActiveSession): void {
    if (active.timer !== null) return;
    active.timer = this.#ports.timers.setTimeout(() => {
      active.timer = null;
      void this.#enqueue(() => this.#saveNow(active));
    }, this.#saveDelayMs);
  }

  sessionEnded(sessionId: string, state: TranscriptState | null): void {
    const active = this.#active;
    if (active === null || active.ended || active.sessionId !== sessionId) return;
    if (state !== null && state.sessionId === sessionId) active.latest = state;
    this.#clearTimer(active);
    active.ended = true;
    void this.#enqueue(async () => {
      await this.#saveNow(active);
      if (active.markerWritten && this.#markers.active === active.documentId) {
        await this.#writeMarkers({ ...this.#markers, active: null });
      }
      if (this.#active === active) this.#active = null;
      this.#publish();
    });
  }

  // ---- Panel requests ---------------------------------------------------------------------

  /** Writes pending finalized content now. Resolves after the write (or its failure) settles. */
  flush(): Promise<void> {
    const active = this.#active;
    if (active === null) return this.#enqueue(() => Promise.resolve());
    this.#clearTimer(active);
    return this.#enqueue(() => this.#saveNow(active));
  }

  /** The full document with its bookmarks. The active session is returned as currently finalized. */
  open(documentId: string): Promise<ArchiveResult<OpenedTranscript>> {
    return this.#enqueue(() => this.#openNow(documentId));
  }

  addBookmark(documentId: string, blockId: string, label?: string): Promise<ArchiveResult<OpenedTranscript>> {
    return this.#enqueue(async () => {
      const active = this.#active;
      const isActive = active !== null && active.documentId === documentId;
      if (isActive) {
        // The bookmark repository checks the stored document, so write the latest finals first.
        this.#clearTimer(active);
        await this.#saveNow(active);
      }
      const stored = await this.#ports.documents.get(documentId);
      if (!stored.ok) return this.#failed("add-bookmark", stored.error);
      if (stored.value === undefined) return { ok: false, failure: "not_found" };
      const block = stored.value.blocks.find((candidate) => candidate.id === blockId);
      if (block === undefined && isActive && this.#saveIssue !== null) return { ok: false, failure: this.#saveIssue };
      if (block?.kind !== "caption") return { ok: false, failure: "not_bookmarkable" };
      const created = createBookmark(
        { document: stored.value, blockId, ...(label === undefined ? {} : { label }) },
        { clock: this.#ports.clock, ids: { next: this.#ports.newBookmarkId } },
      );
      if (!created.ok) {
        return { ok: false, failure: created.error.path[0] === "label" ? "invalid_label" : "not_bookmarkable" };
      }
      const put = await this.#ports.bookmarks.put(created.value);
      if (!put.ok) return this.#failed("add-bookmark", put.error);
      return this.#openNow(documentId);
    });
  }

  /**
   * Builds a Reader transfer bundle (Task 13). For the active session, pending finalized content
   * is written first, so the exported document, its bookmarks and the saved copy agree, and a
   * just-selected recovery caption is part of it. The active session is then exported as
   * currently finalized (as `open` returns it), so a failed save does not block the export.
   * A requested resume target that is not a caption of the document is left out
   * (`resume: "unavailable"`).
   */
  exportTranscript(documentId: string, resumeBlockId?: string): Promise<ExportResult<TransferExport>> {
    return this.#enqueue(async (): Promise<ExportResult<TransferExport>> => {
      const active = this.#active;
      if (active !== null && active.documentId === documentId && !active.ended) {
        this.#clearTimer(active);
        await this.#saveNow(active);
      }
      const opened = await this.#openNow(documentId);
      if (!opened.ok) {
        const failure = opened.failure;
        return { ok: false, failure: isExportFailure(failure) ? failure : "invalid_document" };
      }
      const built = buildTransferExport({
        document: opened.value.document,
        bookmarks: opened.value.bookmarks,
        resumeBlockId,
        exportedAt: this.#ports.clock.now(),
      });
      if (!built.ok) {
        // Codes and sizes only, never transcript text.
        this.#ports.report(
          new Error(
            built.failure === "too_large"
              ? `The transcript export is ${String(built.byteLength ?? 0)} bytes, over the Reader import limit.`
              : "The transcript export did not validate.",
          ),
        );
        return { ok: false, failure: built.failure };
      }
      if (built.value.omittedBookmarkCount > 0) {
        this.#ports.report(new Error(`${String(built.value.omittedBookmarkCount)} bookmarks without a block were not exported.`));
      }
      return built;
    });
  }

  removeBookmark(documentId: string, bookmarkId: string): Promise<ArchiveResult<OpenedTranscript>> {
    return this.#enqueue(async () => {
      const listed = await this.#ports.bookmarks.listByDocument(documentId);
      if (!listed.ok) return this.#failed("remove-bookmark", listed.error);
      // Only a bookmark of this document is removed; an unknown ID is already gone (idempotent).
      if (listed.value.some((bookmark) => bookmark.id === bookmarkId)) {
        const removed = await this.#ports.bookmarks.remove(bookmarkId);
        if (!removed.ok) return this.#failed("remove-bookmark", removed.error);
      }
      return this.#openNow(documentId);
    });
  }

  // ---- internals --------------------------------------------------------------------------

  async #openNow(documentId: string): Promise<ArchiveResult<OpenedTranscript>> {
    const active = this.#active;
    let document: AccessibleDocument;
    if (active !== null && active.documentId === documentId && !active.ended && active.latest !== null) {
      const built = await this.#build(active, active.latest);
      if (!built.ok) return { ok: false, failure: "invalid_document" };
      document = built.value;
    } else {
      const stored = await this.#ports.documents.get(documentId);
      if (!stored.ok) return this.#failed("open", stored.error);
      if (stored.value === undefined) return { ok: false, failure: "not_found" };
      document = stored.value;
    }
    const bookmarks = await this.#ports.bookmarks.listByDocument(documentId);
    if (!bookmarks.ok) return this.#failed("open", bookmarks.error);
    return { ok: true, value: { document, bookmarks: bookmarks.value, status: this.#status(documentId) } };
  }

  async #saveNow(active: ActiveSession): Promise<void> {
    const state = active.latest;
    if (state === null || (state.finals.length === 0 && state.gaps.length === 0)) return;
    if (active.savedState !== null && !finalizedChanged(active.savedState, state) && active.savedMedia === active.media) return;
    const media = active.media;
    const built = await this.#build(active, state, media);
    if (!built.ok) {
      this.#ports.report(new Error(`The transcript document is invalid (${built.error.code}); it was not saved.`));
      this.#setSaveIssue("invalid_document");
      return;
    }
    const put = await this.#ports.documents.put(built.value);
    if (!put.ok) {
      this.#ports.report(new Error(`The transcript could not be saved (${put.error.code}).`));
      this.#setSaveIssue(toIssue(put.error));
      return;
    }
    active.saved = put.value.document;
    active.savedState = state;
    active.savedMedia = media;
    if (put.value.removedBookmarkIds.length > 0) {
      this.#ports.report(
        new Error(`${String(put.value.removedBookmarkIds.length)} bookmarks lost their block and were removed.`),
      );
    }
    this.#summaries.set(active.documentId, summarize(put.value.document));
    this.#saveIssue = null;
    if (!active.markerWritten && !active.ended) {
      active.markerWritten = true;
      await this.#writeMarkers({ ...this.#markers, active: active.documentId });
    }
    this.#publish();
  }

  async #build(
    active: ActiveSession,
    state: TranscriptState,
    media: MediaTimeline | null = active.media,
  ): Promise<DocumentResult<AccessibleDocument>> {
    const meta = await active.meta;
    return toAccessibleDocument(state, {
      title: meta.title,
      sourceUrl: meta.sourceUrl,
      clock: this.#ports.clock,
      ...(active.saved === null ? {} : { previous: active.saved }),
      ...(media === null ? {} : { mapMedia: (range: TimeRange) => mapCaptureRange(media, range) }),
    });
  }

  async #writeMarkers(markers: SessionMarkers): Promise<void> {
    this.#markers = markers;
    try {
      await this.#ports.markers.write(markers);
    } catch (error: unknown) {
      // Only restore after a restart is affected; the transcript itself is saved.
      this.#ports.report(error);
    }
  }

  #status(documentId: string): SavedSessionStatus {
    const active = this.#active;
    if (active !== null && !active.ended && active.documentId === documentId) return "active";
    return this.#markers.interrupted.includes(documentId) ? "interrupted" : "completed";
  }

  #failed(operation: string, error: RepositoryError): { readonly ok: false; readonly failure: ArchiveFailure } {
    this.#ports.report(new Error(`Transcript ${operation} failed (${error.code}).`));
    return { ok: false, failure: toIssue(error) };
  }

  #setSaveIssue(issue: ArchiveIssue): void {
    this.#saveIssue = issue;
    this.#publish();
  }

  #clearTimer(active: ActiveSession): void {
    if (active.timer === null) return;
    this.#ports.timers.clearTimeout(active.timer);
    active.timer = null;
  }

  #publish(): void {
    this.#ports.publish(this.view);
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.then(
      () => undefined,
      (error: unknown) => this.#ports.report(error),
    );
    return run;
  }
}

function finalizedChanged(previous: TranscriptState, next: TranscriptState): boolean {
  // The reducer keeps the `finals` and `gaps` arrays when only provisional text changes.
  return previous.finals !== next.finals || previous.gaps !== next.gaps;
}

function summarize(document: AccessibleDocument): StoredSummary {
  let captionCount = 0;
  let gapCount = 0;
  let lastEndSeconds = 0;
  for (const block of document.blocks) {
    if (block.kind === "caption") captionCount += 1;
    else if (block.kind === "gap") gapCount += 1;
    lastEndSeconds = Math.max(lastEndSeconds, block.source.endSeconds ?? 0);
  }
  return {
    documentId: document.id,
    title: document.title,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    captionCount,
    gapCount,
    lastEndSeconds,
  };
}

function toIssue(error: RepositoryError): ArchiveIssue {
  if (error.kind === "StorageQuotaError") return "storage_quota_exceeded";
  if (error.kind === "PersistenceError") return "persistence_error";
  return "invalid_document";
}

/** Source URL without query, fragment or credentials; `null` when not an http(s) URL. */
export function transcriptSourceUrl(url: string | undefined): string | null {
  if (url === undefined) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null; // not a URL: use the placeholder
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  parsed.search = "";
  parsed.hash = "";
  parsed.username = "";
  parsed.password = "";
  return parsed.href;
}

export function transcriptTitle(pageTitle: string | undefined, startedAt: Date): string {
  const collapsed = (pageTitle ?? "").replace(/\s+/gu, " ").trim();
  const points = [...collapsed];
  const page =
    points.length === 0
      ? "Captured tab"
      : points.length > MAX_TITLE_PAGE_LENGTH
        ? `${points.slice(0, MAX_TITLE_PAGE_LENGTH - 1).join("")}…`
        : collapsed;
  const time = Number.isFinite(startedAt.getTime()) ? `${startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC` : "unknown time";
  return `Captions — ${page} — ${time}`;
}

function documentMeta(info: CapturedTabInfo, startedAt: Date): DocumentMeta {
  return {
    title: transcriptTitle(info.title, startedAt),
    sourceUrl: transcriptSourceUrl(info.url) ?? PLACEHOLDER_SOURCE_URL,
  };
}

function unique(ids: readonly string[]): readonly string[] {
  return [...new Set(ids)];
}

function compareDesc(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}
