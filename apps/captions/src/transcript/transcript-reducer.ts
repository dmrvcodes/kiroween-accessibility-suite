/**
 * Deterministic transcript reduction (C-4, C-5, C-7).
 *
 * State is owned by one capture session and keyed by `(sessionId, segmentId)`: events of any
 * other session are ignored.
 *
 * Rules
 * - A provisional (interim) revision replaces the shown one only when its revision is newer.
 * - A final is terminal. It removes the provisional text of its segment and is accepted once.
 *   A final with empty text is a retraction: the segment closes without a finalized caption
 *   (Task 7 behaviour of the gateway normalizer).
 * - Events for a closed segment are ignored. A final with different text, or a revision newer
 *   than the accepted final, is counted as a conflict; accepted text never changes.
 * - Gaps are explicit capture ranges with no audio. Overlapping or touching gaps are merged
 *   into their union, so the result does not depend on arrival order.
 * - Finalized captions and gaps are ordered by capture start time, then end time, then gaps
 *   before captions, then identifier. Arrival order never affects the order.
 *
 * Memory: finalized captions grow with the session (the gateway caps a session at 30 minutes);
 * provisional segments are capped at `MAX_INTERIM_SEGMENTS`. Side-panel snapshots carry at most
 * `MAX_VIEW_ENTRIES` recent entries (see `toTranscriptView`).
 *
 * Pure: no browser globals, no clock and no logging. Inputs are never mutated.
 */
import {
  createDocument,
  normalizeText,
  updateDocument,
  type AccessibleDocument,
  type BlockDraft,
  type Clock,
  type DocumentResult,
  type IdGenerator,
} from "@accessibility/core";
import {
  TRANSCRIPT_GAP_REASONS,
  type TimeRange,
  type TranscriptEvent,
  type TranscriptGapEvent,
  type TranscriptGapReason,
} from "@accessibility/core/speech-protocol";

export type { TimeRange, TranscriptEvent, TranscriptGapEvent } from "@accessibility/core/speech-protocol";
import type { MediaMapping } from "../media/time-mapping";

/** Everything the reducer accepts. */
export type TranscriptInput = TranscriptEvent | TranscriptGapEvent;

/** Provisional segments kept at once. The gateway opens one segment at a time, so this is ample. */
export const MAX_INTERIM_SEGMENTS = 8;
/** Finalized captions and gaps carried in one side-panel snapshot. */
export const MAX_VIEW_ENTRIES = 200;

export interface CaptionSegment {
  readonly segmentId: string;
  readonly revision: number;
  readonly text: string;
  readonly range: TimeRange;
}

export interface TranscriptGap {
  readonly range: TimeRange;
  /** Unique, in `TRANSCRIPT_GAP_REASONS` order. */
  readonly reasons: readonly TranscriptGapReason[];
}

/** A segment that accepts no further events: finalized, or retracted by an empty final. */
interface ClosedSegment {
  readonly revision: number;
  /** Normalized accepted text; empty for a retraction. */
  readonly text: string;
}

export interface TranscriptState {
  readonly sessionId: string;
  /** Provisional segments in chronological order. */
  readonly interim: readonly CaptionSegment[];
  /** Finalized segments in chronological order. */
  readonly finals: readonly CaptionSegment[];
  /** Disjoint gaps in chronological order. */
  readonly gaps: readonly TranscriptGap[];
  readonly closed: ReadonlyMap<string, ClosedSegment>;
  /** Diagnostics: events that tried to change a closed segment. */
  readonly conflicts: number;
}

export type ReductionOutcome =
  | { readonly kind: "applied" }
  | {
      readonly kind: "ignored";
      readonly reason: "other_session" | "stale_revision" | "duplicate" | "after_final" | "empty_gap";
    }
  | { readonly kind: "conflict"; readonly segmentId: string };

export interface Reduction {
  /** The same object as the input state unless the outcome is `applied` or `conflict`. */
  readonly state: TranscriptState;
  readonly outcome: ReductionOutcome;
}

export function newTranscript(sessionId: string): TranscriptState {
  return { sessionId, interim: [], finals: [], gaps: [], closed: new Map(), conflicts: 0 };
}

export function reduceTranscript(state: TranscriptState, event: TranscriptInput): Reduction {
  if (event.sessionId !== state.sessionId) return ignored(state, "other_session");
  return event.type === "gap" ? reduceGap(state, event) : reduceSegment(state, event);
}

/**
 * Drops all provisional text, keeping finals and gaps (Task 10). Used when the gateway stream that
 * produced it was lost: its provisional segments can never be finalized, and the replayed audio is
 * transcribed again under new segment IDs. Returns the same object when nothing is provisional.
 */
export function discardProvisional(state: TranscriptState): TranscriptState {
  return state.interim.length === 0 ? state : { ...state, interim: [] };
}

/** Reduces events in order. Convenience for tests and replays. */
export function reduceAll(state: TranscriptState, events: readonly TranscriptInput[]): TranscriptState {
  return events.reduce((current, event) => reduceTranscript(current, event).state, state);
}

function reduceSegment(state: TranscriptState, event: TranscriptEvent): Reduction {
  const closed = state.closed.get(event.segmentId);
  if (closed !== undefined) {
    const changesText = event.type === "final" && normalizeText(event.text) !== closed.text;
    if (changesText || event.revision > closed.revision) {
      return {
        state: { ...state, conflicts: state.conflicts + 1 },
        outcome: { kind: "conflict", segmentId: event.segmentId },
      };
    }
    return ignored(state, event.type === "final" ? "duplicate" : "after_final");
  }

  const shown = state.interim.find((segment) => segment.segmentId === event.segmentId);
  if (shown !== undefined) {
    if (event.revision < shown.revision) return ignored(state, "stale_revision");
    if (event.revision === shown.revision && event.type === "interim") return ignored(state, "duplicate");
  }

  const segment: CaptionSegment = {
    segmentId: event.segmentId,
    revision: event.revision,
    text: event.text,
    range: event.range,
  };
  const others = state.interim.filter((candidate) => candidate.segmentId !== event.segmentId);

  if (event.type === "interim") {
    const interim = insertSorted(others, segment, compareSegments);
    return applied({ ...state, interim: interim.slice(Math.max(0, interim.length - MAX_INTERIM_SEGMENTS)) });
  }

  const text = normalizeText(event.text);
  const closedSegments = new Map(state.closed);
  closedSegments.set(event.segmentId, { revision: event.revision, text });
  return applied({
    ...state,
    interim: others,
    finals: text === "" ? state.finals : insertSorted(state.finals, segment, compareSegments),
    closed: closedSegments,
  });
}

function reduceGap(state: TranscriptState, event: TranscriptGapEvent): Reduction {
  const { startSeconds, endSeconds } = event.range;
  if (!(endSeconds > startSeconds)) return ignored(state, "empty_gap");

  let merged: TranscriptGap = { range: { startSeconds, endSeconds }, reasons: [event.reason] };
  const kept: TranscriptGap[] = [];
  for (const gap of state.gaps) {
    if (gap.range.startSeconds <= merged.range.endSeconds && merged.range.startSeconds <= gap.range.endSeconds) {
      merged = unionGap(gap, merged);
    } else {
      kept.push(gap);
    }
  }
  const covering = state.gaps.find((gap) => sameGap(gap, merged));
  if (covering !== undefined) return ignored(state, "duplicate");
  return applied({ ...state, gaps: insertSorted(kept, merged, compareGaps) });
}

function unionGap(a: TranscriptGap, b: TranscriptGap): TranscriptGap {
  return {
    range: {
      startSeconds: Math.min(a.range.startSeconds, b.range.startSeconds),
      endSeconds: Math.max(a.range.endSeconds, b.range.endSeconds),
    },
    reasons: TRANSCRIPT_GAP_REASONS.filter((reason) => a.reasons.includes(reason) || b.reasons.includes(reason)),
  };
}

function sameGap(a: TranscriptGap, b: TranscriptGap): boolean {
  return (
    a.range.startSeconds === b.range.startSeconds &&
    a.range.endSeconds === b.range.endSeconds &&
    a.reasons.length === b.reasons.length &&
    a.reasons.every((reason, index) => b.reasons[index] === reason)
  );
}

function applied(state: TranscriptState): Reduction {
  return { state, outcome: { kind: "applied" } };
}

function ignored(state: TranscriptState, reason: Extract<ReductionOutcome, { kind: "ignored" }>["reason"]): Reduction {
  return { state, outcome: { kind: "ignored", reason } };
}

// ---- Ordering -----------------------------------------------------------------------------

function compareRanges(a: TimeRange, b: TimeRange): number {
  return a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareSegments(a: CaptionSegment, b: CaptionSegment): number {
  return compareRanges(a.range, b.range) || compareIds(a.segmentId, b.segmentId);
}

function compareGaps(a: TranscriptGap, b: TranscriptGap): number {
  return compareRanges(a.range, b.range);
}

/** Inserts into an already sorted list; new items usually belong at the end. */
function insertSorted<T>(items: readonly T[], item: T, compare: (a: T, b: T) => number): readonly T[] {
  let index = items.length;
  while (index > 0 && compare(items[index - 1] as T, item) > 0) index -= 1;
  return [...items.slice(0, index), item, ...items.slice(index)];
}

// ---- Entries and view ---------------------------------------------------------------------

export type TranscriptEntry =
  | {
      readonly kind: "caption";
      readonly id: string;
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
      readonly range: TimeRange;
      /** Media-time mapping (Task 12). Set by the coordinator for the panel view only; the reducer never sets it. */
      readonly media?: MediaMapping | undefined;
    }
  | {
      readonly kind: "gap";
      readonly id: string;
      readonly text: string;
      readonly range: TimeRange;
      readonly reasons: readonly TranscriptGapReason[];
    };

/** Stable block ID of a finalized caption, derived from session and segment. */
export function captionBlockId(sessionId: string, segmentId: string): string {
  return `${sessionId}:caption:${segmentId}`;
}

/** Block ID of a gap, derived from session and the (merged) gap range. */
export function gapBlockId(sessionId: string, range: TimeRange): string {
  return `${sessionId}:gap:${String(range.startSeconds)}-${String(range.endSeconds)}`;
}

export function transcriptDocumentId(sessionId: string): string {
  return `captions-session:${sessionId}`;
}

/** Finalized captions and gaps in chronological order. Provisional text is never included. */
export function transcriptEntries(state: TranscriptState): readonly TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  let g = 0;
  for (const segment of state.finals) {
    while (g < state.gaps.length && gapPrecedes(state.gaps[g] as TranscriptGap, segment)) {
      entries.push(gapEntry(state.sessionId, state.gaps[g] as TranscriptGap));
      g += 1;
    }
    entries.push({
      kind: "caption",
      id: captionBlockId(state.sessionId, segment.segmentId),
      segmentId: segment.segmentId,
      revision: segment.revision,
      text: segment.text,
      range: segment.range,
    });
  }
  for (; g < state.gaps.length; g += 1) entries.push(gapEntry(state.sessionId, state.gaps[g] as TranscriptGap));
  return entries;
}

/** Gaps sort before captions with an identical range. */
function gapPrecedes(gap: TranscriptGap, segment: CaptionSegment): boolean {
  return compareRanges(gap.range, segment.range) <= 0;
}

function gapEntry(sessionId: string, gap: TranscriptGap): TranscriptEntry {
  return { kind: "gap", id: gapBlockId(sessionId, gap.range), text: gapText(gap.range), range: gap.range, reasons: gap.reasons };
}

/** Human-readable gap description, e.g. "Audio unavailable from 0:12 to 0:19". */
export function gapText(range: TimeRange): string {
  return `Audio unavailable from ${formatCaptureTime(Math.floor(range.startSeconds))} to ${formatCaptureTime(Math.ceil(range.endSeconds))}`;
}

/** `m:ss`, or `h:mm:ss` from one hour. */
export function formatCaptureTime(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/**
 * What the side panel receives. Snapshots are sent whole on each change (a port delivers in
 * order and a new port gets the current snapshot), so the finalized part is capped at the most
 * recent `limit` entries instead of introducing a delta protocol. The full transcript stays in
 * the service worker; Task 11 persists it for search and completed-session views.
 */
export interface TranscriptView {
  readonly sessionId: string | null;
  readonly interim: readonly CaptionSegment[];
  readonly entries: readonly TranscriptEntry[];
  /** Earlier finalized entries not carried in this view. */
  readonly omittedEntryCount: number;
}

export const EMPTY_TRANSCRIPT_VIEW: TranscriptView = { sessionId: null, interim: [], entries: [], omittedEntryCount: 0 };

export function toTranscriptView(state: TranscriptState | null, limit: number = MAX_VIEW_ENTRIES): TranscriptView {
  if (state === null) return EMPTY_TRANSCRIPT_VIEW;
  const entries = transcriptEntries(state);
  const omittedEntryCount = Math.max(0, entries.length - Math.max(0, limit));
  return { sessionId: state.sessionId, interim: state.interim, entries: entries.slice(omittedEntryCount), omittedEntryCount };
}

// ---- Shared document conversion ---------------------------------------------------------

export interface TranscriptDocumentOptions {
  readonly title: string;
  /** http(s) URL of the captured tab; the shared document model rejects other schemes. */
  readonly sourceUrl: string;
  readonly clock: Clock;
  /** A document produced earlier for the same session; its ID and `createdAt` are kept. */
  readonly previous?: AccessibleDocument;
  /** Media-time mapping of a finalized caption's capture range (Task 12). */
  readonly mapMedia?: (range: TimeRange) => MediaMapping;
}

/**
 * Converts finalized captions and gaps to a validated shared document (C-7, C-9, SF-1).
 *
 * Source representation (Task 12): a caption whose capture range maps to the observed video
 * (`mapMedia` returns `mapped`) gets `sourceType: "media"` and the **media** time range, so the
 * portable document points at the moment in the video. Every other caption, and every gap, keeps
 * `sourceType: "transcript"` and the **capture** time range (a gap describes missing captured
 * audio, not a place in the video). Block IDs are derived from the session and segment (or gap
 * range), never from the source, so a block keeps its ID when its mapping changes.
 * Pure: the same state, options and clock time give an equal document.
 */
export function toAccessibleDocument(
  state: TranscriptState,
  options: TranscriptDocumentOptions,
): DocumentResult<AccessibleDocument> {
  const blocks = transcriptEntries(state).map((entry): BlockDraft => {
    const mapping = entry.kind === "caption" && options.mapMedia !== undefined ? options.mapMedia(entry.range) : null;
    return {
      id: entry.id,
      kind: entry.kind,
      text: entry.text,
      source:
        mapping?.status === "mapped"
          ? {
              sourceUrl: options.sourceUrl,
              sourceType: "media",
              startSeconds: mapping.startSeconds,
              endSeconds: mapping.endSeconds,
            }
          : {
              sourceUrl: options.sourceUrl,
              sourceType: "transcript",
              startSeconds: entry.range.startSeconds,
              endSeconds: entry.range.endSeconds,
            },
    };
  });
  const documentId = options.previous?.id ?? transcriptDocumentId(state.sessionId);
  // Every block has an explicit ID, so the generator supplies only the document ID.
  const ids: IdGenerator = { next: () => documentId };
  if (options.previous !== undefined) {
    return updateDocument(options.previous, { title: options.title, blocks }, { clock: options.clock, ids });
  }
  return createDocument({ title: options.title, blocks }, { clock: options.clock, ids });
}
