import "fake-indexeddb/auto";
import { createApplicationStorage, type ApplicationStorage, type DocumentRepository } from "@accessibility/browser";
import { afterEach, describe, expect, it } from "vitest";
import { handleArchiveCommand } from "../src/background/archive-commands";
import { recoveryItemsFromDocument, selectRecoveryWindow } from "../src/captions/recovery-window";
import type { OffscreenEvent, OffscreenResult, SessionSnapshot } from "../src/protocol/runtime-messages";
import { SessionCoordinator, type CoordinatorClock, type CoordinatorPorts } from "../src/session/session-coordinator";
import type { ArchiveView } from "../src/transcript/archive-view";
import { createSessionMarkerStore, SESSION_MARKERS_STORAGE_KEY } from "../src/transcript/session-markers";
import {
  ARCHIVE_SAVE_DELAY_MS,
  PLACEHOLDER_SOURCE_URL,
  TranscriptArchive,
  transcriptSourceUrl,
  transcriptTitle,
  type CapturedTabInfo,
} from "../src/transcript/transcript-archive";
import {
  captionBlockId,
  newTranscript,
  reduceAll,
  transcriptDocumentId,
  transcriptEntries,
  type TranscriptEvent,
  type TranscriptInput,
} from "../src/transcript/transcript-reducer";

class FakeTimers implements CoordinatorClock {
  #now = 0;
  #nextId = 0;
  readonly #tasks = new Map<number, { readonly due: number; readonly callback: () => void }>();
  setTimeout(callback: () => void, delayMs: number): unknown {
    this.#nextId += 1;
    this.#tasks.set(this.#nextId, { due: this.#now + delayMs, callback });
    return this.#nextId;
  }
  clearTimeout(handle: unknown): void {
    if (typeof handle === "number") this.#tasks.delete(handle);
  }
  get pending(): number {
    return this.#tasks.size;
  }
  advanceBy(delayMs: number): void {
    this.#now += delayMs;
    for (const [id, task] of [...this.#tasks.entries()].sort(([, a], [, b]) => a.due - b.due)) {
      if (task.due > this.#now) continue;
      this.#tasks.delete(id);
      task.callback();
    }
  }
}

/** In-memory `chrome.storage.local` stand-in; survives a simulated service-worker restart. */
function memoryArea(): { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; items: Map<string, unknown> } {
  const items = new Map<string, unknown>();
  return {
    items,
    get: (key) => Promise.resolve(items.has(key) ? { [key]: structuredClone(items.get(key)) } : {}),
    set: (next) => {
      for (const [key, value] of Object.entries(next)) items.set(key, structuredClone(value));
      return Promise.resolve();
    },
  };
}

/** The real Dexie repository, with a switch that makes `put` fail like a storage error. */
function faultyDocuments(real: DocumentRepository): DocumentRepository & { fail: boolean; puts: number } {
  const repository = {
    fail: false,
    puts: 0,
    get: real.get,
    list: real.list,
    remove: real.remove,
    put: (document: Parameters<DocumentRepository["put"]>[0]) => {
      repository.puts += 1;
      if (repository.fail) {
        return Promise.resolve({
          ok: false as const,
          error: {
            kind: "PersistenceError" as const,
            code: "persistence_error" as const,
            message: "Local storage could not complete the operation.",
            operation: "put-document" as const,
          },
        });
      }
      return real.put(document);
    },
  };
  return repository;
}

const T0 = new Date("2026-11-25T09:30:00.000Z");
let openStorages: ApplicationStorage[] = [];

afterEach(async () => {
  for (const storage of openStorages) storage.database.close();
  openStorages = [];
  await createApplicationStorage("kiroween-captions").database.delete();
});

interface Harness {
  readonly storage: ApplicationStorage;
  readonly documents: ReturnType<typeof faultyDocuments>;
  readonly archive: TranscriptArchive;
  readonly timers: FakeTimers;
  readonly views: ArchiveView[];
  readonly reported: unknown[];
}

function harness(
  area = memoryArea(),
  tab: CapturedTabInfo = { url: "https://lessons.example/biology/photosynthesis?token=secret#t=10", title: "Photosynthesis lesson" },
): Harness {
  const storage = createApplicationStorage("kiroween-captions");
  openStorages.push(storage);
  const documents = faultyDocuments(storage.documents);
  const timers = new FakeTimers();
  const views: ArchiveView[] = [];
  const reported: unknown[] = [];
  let now = T0.getTime();
  let bookmarkIds = 0;
  const archive = new TranscriptArchive({
    documents,
    bookmarks: storage.bookmarks,
    markers: createSessionMarkerStore(area),
    timers,
    clock: {
      now: () => {
        now += 1_000;
        return new Date(now);
      },
    },
    newBookmarkId: () => {
      bookmarkIds += 1;
      return `bookmark-${String(bookmarkIds)}`;
    },
    describeTab: () => Promise.resolve(tab),
    publish: (view) => views.push(view),
    report: (error) => reported.push(error),
  });
  return { storage, documents, archive, timers, views, reported };
}

const final = (sessionId: string, segmentId: string, start: number, end: number, text: string): TranscriptEvent => ({
  type: "final",
  sessionId,
  segmentId,
  revision: 1,
  text,
  range: { startSeconds: start, endSeconds: end },
});
const interim = (sessionId: string, segmentId: string, start: number, end: number, text: string): TranscriptEvent => ({
  type: "interim",
  sessionId,
  segmentId,
  revision: 0,
  text,
  range: { startSeconds: start, endSeconds: end },
});
const gap = (sessionId: string, start: number, end: number): TranscriptInput => ({
  type: "gap",
  sessionId,
  range: { startSeconds: start, endSeconds: end },
  reason: "connection_lost",
});

/** Waits until every queued archive task has finished (the queue is strictly ordered). */
const idle = async (archive: TranscriptArchive): Promise<void> => {
  await archive.open("captions-session:none");
};

// ---- Minimal coordinator ports ------------------------------------------------------------

class Ports implements CoordinatorPorts {
  readonly published: SessionSnapshot[] = [];
  readonly reported: unknown[] = [];
  #ids = 0;
  getStreamId = (): Promise<string> => Promise.resolve("stream-id");
  startOffscreen = (): Promise<OffscreenResult> => Promise.resolve({ ok: true });
  stopOffscreen = (): Promise<void> => Promise.resolve();
  publish = (snapshot: SessionSnapshot): void => {
    this.published.push(snapshot);
  };
  newSessionId = (): string => {
    this.#ids += 1;
    return `session-${String(this.#ids)}`;
  };
  getCredential = (): Promise<string | null> => Promise.resolve("credential");
  credentialRejected = (): Promise<void> => Promise.resolve();
  report = (error: unknown): void => {
    this.reported.push(error);
  };
}

let seq = 0;
const offscreenTranscript = (input: TranscriptEvent): OffscreenEvent => {
  seq += 1;
  return { target: "background", type: "offscreen.transcript", protocolVersion: 1, sessionId: input.sessionId, seq, event: input };
};
const offscreenEnded = (sessionId: string, code: "reconnect_exhausted"): OffscreenEvent => {
  seq += 1;
  return {
    target: "background",
    type: "offscreen.ended",
    protocolVersion: 1,
    sessionId,
    seq,
    outcome: { kind: "error", failure: { code, diagnostic: "Reconnect policy exhausted." } },
  };
};

function coordinatorWith(h: Harness): { coordinator: SessionCoordinator; ports: Ports } {
  const ports = new Ports();
  return { ports, coordinator: new SessionCoordinator(ports, "ws://127.0.0.1:1/stream", { sink: h.archive, clock: h.timers }) };
}

describe("TranscriptArchive persistence (C-7)", () => {
  it("coalesces finalized changes into one save after the delay and never saves provisional text", async () => {
    const h = harness();
    await h.archive.initialize();
    const { coordinator } = coordinatorWith(h);
    await coordinator.start(7);
    await coordinator.handleOffscreenEvent(offscreenTranscript(interim("session-1", "seg-1", 0, 1, "Light")));
    expect(h.timers.pending).toBe(0); // provisional-only change: nothing scheduled
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-1", 0, 2, "Light energy.")));
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-2", 2, 4, "Becomes sugar.")));
    await coordinator.handleOffscreenEvent(offscreenTranscript(interim("session-1", "seg-3", 4, 5, "Provisional words")));

    const documentId = transcriptDocumentId("session-1");
    h.timers.advanceBy(ARCHIVE_SAVE_DELAY_MS - 1);
    await idle(h.archive);
    expect(h.documents.puts).toBe(0);
    expect(await h.storage.documents.get(documentId)).toEqual({ ok: true, value: undefined });

    h.timers.advanceBy(1);
    await idle(h.archive);
    expect(h.documents.puts).toBe(1);
    const stored = await h.storage.documents.get(documentId);
    if (!stored.ok || stored.value === undefined) throw new Error("expected a saved document");
    expect(stored.value.blocks.map((block) => [block.id, block.kind, block.text])).toEqual([
      [captionBlockId("session-1", "seg-1"), "caption", "Light energy."],
      [captionBlockId("session-1", "seg-2"), "caption", "Becomes sugar."],
    ]);
    expect(JSON.stringify(stored.value)).not.toContain("Provisional words");
    // Privacy decisions for source URL and title.
    expect(stored.value.blocks[0]?.source).toEqual({
      sourceUrl: "https://lessons.example/biology/photosynthesis",
      sourceType: "transcript",
      startSeconds: 0,
      endSeconds: 2,
    });
    expect(stored.value.title).toBe("Captions — Photosynthesis lesson — 2026-11-25 09:30 UTC");
    expect(h.views.at(-1)?.sessions.map((session) => [session.documentId, session.status, session.captionCount])).toEqual([
      [documentId, "active", 2],
    ]);
  });

  it("flushes on Stop without waiting for the delay and keeps block IDs and createdAt across saves", async () => {
    const h = harness();
    await h.archive.initialize();
    const { coordinator } = coordinatorWith(h);
    await coordinator.start(7);
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-1", 0, 2, "First.")));
    h.timers.advanceBy(ARCHIVE_SAVE_DELAY_MS);
    await idle(h.archive);
    const first = await h.storage.documents.get(transcriptDocumentId("session-1"));
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-2", 2, 3, "Second.")));
    await coordinator.stop("session-1");
    await idle(h.archive);
    const second = await h.storage.documents.get(transcriptDocumentId("session-1"));
    if (!first.ok || !second.ok || first.value === undefined || second.value === undefined) throw new Error("expected saves");
    expect(h.documents.puts).toBe(2);
    expect(second.value.createdAt).toBe(first.value.createdAt);
    expect(second.value.blocks[0]).toEqual(first.value.blocks[0]);
    expect(second.value.blocks.map((block) => block.text)).toEqual(["First.", "Second."]);
    expect(h.views.at(-1)?.sessions[0]?.status).toBe("completed");
  });

  it("flushes the finalized transcript and explicit gaps when reconnect is exhausted", async () => {
    const h = harness();
    await h.archive.initialize();
    const { coordinator } = coordinatorWith(h);
    await coordinator.start(7);
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-1", 0, 2, "Kept.")));
    seq += 1;
    await coordinator.handleOffscreenEvent({
      target: "background",
      type: "offscreen.audio-gap",
      protocolVersion: 1,
      sessionId: "session-1",
      seq,
      gap: { reason: "connection_lost", startSeconds: 2, endSeconds: 6 },
    });
    await coordinator.handleOffscreenEvent(offscreenEnded("session-1", "reconnect_exhausted"));
    await idle(h.archive);
    const stored = await h.storage.documents.get(transcriptDocumentId("session-1"));
    if (!stored.ok || stored.value === undefined) throw new Error("expected a saved document");
    expect(stored.value.blocks.map((block) => block.kind)).toEqual(["caption", "gap"]);
    expect(coordinator.getSnapshot().state.phase).toBe("stopped");
  });

  it("reports a failed save as a non-blocking status, keeps capturing and recovers on the next final", async () => {
    const h = harness();
    await h.archive.initialize();
    const { coordinator, ports } = coordinatorWith(h);
    await coordinator.start(7);
    h.documents.fail = true;
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-1", 0, 2, "Hello.")));
    h.timers.advanceBy(ARCHIVE_SAVE_DELAY_MS);
    await idle(h.archive);
    expect(h.archive.view.saveIssue).toBe("persistence_error");
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
    expect(h.reported.map(String).join(" ")).not.toContain("Hello.");

    h.documents.fail = false;
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-2", 2, 3, "World.")));
    expect(ports.published.at(-1)?.transcript.entries.map((entry) => entry.text)).toEqual(["Hello.", "World."]);
    h.timers.advanceBy(ARCHIVE_SAVE_DELAY_MS);
    await idle(h.archive);
    expect(h.archive.view.saveIssue).toBeNull();
    const stored = await h.storage.documents.get(transcriptDocumentId("session-1"));
    expect(stored.ok && stored.value?.blocks.length).toBe(2);
  });

  it("uses a placeholder source and generic title when the tab URL is unavailable or not http(s)", () => {
    expect(transcriptSourceUrl(undefined)).toBeNull();
    expect(transcriptSourceUrl("chrome://settings/")).toBeNull();
    expect(transcriptSourceUrl("file:///Users/me/lesson.html")).toBeNull();
    expect(transcriptSourceUrl("https://user:pw@example.test/a?b=c#d")).toBe("https://example.test/a");
    expect(PLACEHOLDER_SOURCE_URL).toMatch(/^https:\/\/[^/]+\.invalid\//u);
    expect(transcriptTitle(undefined, T0)).toBe("Captions — Captured tab — 2026-11-25 09:30 UTC");
    expect([...transcriptTitle("x".repeat(300), T0)].length).toBeLessThan(120);
  });
});

describe("TranscriptArchive restore after a service-worker restart (C-7)", () => {
  it("lists completed and interrupted sessions from a new archive instance and opens them", async () => {
    const area = memoryArea();
    const before = harness(area);
    await before.archive.initialize();
    const { coordinator } = coordinatorWith(before);
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-1", "seg-1", 0, 2, "Completed one.")));
    await coordinator.stop("session-1");
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(offscreenTranscript(final("session-2", "seg-1", 0, 3, "Interrupted one.")));
    before.timers.advanceBy(ARCHIVE_SAVE_DELAY_MS);
    await idle(before.archive);
    expect(area.items.get(SESSION_MARKERS_STORAGE_KEY)).toEqual({ active: transcriptDocumentId("session-2"), interrupted: [] });
    // The worker stops here without ending session-2. A new worker starts with fresh state.
    before.storage.database.close();

    const after = harness(area);
    await after.archive.initialize();
    const listed = after.archive.view.sessions.map((session) => [session.documentId, session.status]);
    expect(listed).toEqual(
      expect.arrayContaining([
        [transcriptDocumentId("session-1"), "completed"],
        [transcriptDocumentId("session-2"), "interrupted"],
      ]),
    );
    expect(listed).toHaveLength(2);
    const opened = await after.archive.open(transcriptDocumentId("session-2"));
    expect(opened.ok && opened.value.status).toBe("interrupted");
    expect(opened.ok && opened.value.document.blocks.map((block) => block.text)).toEqual(["Interrupted one."]);
    expect(area.items.get(SESSION_MARKERS_STORAGE_KEY)).toEqual({ active: null, interrupted: [transcriptDocumentId("session-2")] });
  });
});

describe("TranscriptArchive bookmarks (C-8)", () => {
  async function activeSession(h: Harness, inputs: readonly TranscriptInput[]): Promise<void> {
    h.archive.sessionStarted("s", 1);
    h.archive.transcriptChanged(reduceAll(newTranscript("s"), inputs));
    await idle(h.archive);
  }

  it("bookmarks a finalized caption of the active session before its delayed save and keeps it after restart", async () => {
    const area = memoryArea();
    const h = harness(area);
    await h.archive.initialize();
    await activeSession(h, [final("s", "seg-1", 0, 2, "Chlorophyll absorbs light.")]);
    const documentId = transcriptDocumentId("s");
    const added = await h.archive.addBookmark(documentId, captionBlockId("s", "seg-1"), "  Key idea  ");
    if (!added.ok) throw new Error(`expected a bookmark, got ${added.failure}`);
    expect(added.value.bookmarks).toEqual([
      { id: "bookmark-1", documentId, blockId: captionBlockId("s", "seg-1"), createdAt: expect.any(String), label: "Key idea" },
    ]);
    h.storage.database.close();

    const after = harness(area);
    await after.archive.initialize();
    const reopened = await after.archive.open(documentId);
    expect(reopened.ok && reopened.value.bookmarks.map((bookmark) => bookmark.label)).toEqual(["Key idea"]);
    const removed = await after.archive.removeBookmark(documentId, "bookmark-1");
    expect(removed.ok && removed.value.bookmarks).toEqual([]);
    expect(await after.storage.bookmarks.listByDocument(documentId)).toEqual({ ok: true, value: [] });
  });

  it("refuses bookmarks on provisional text, gaps, unknown blocks and over-long labels", async () => {
    const h = harness();
    await h.archive.initialize();
    const inputs = [final("s", "seg-1", 0, 2, "Final."), gap("s", 2, 5), interim("s", "seg-2", 5, 6, "Provisional")];
    await activeSession(h, inputs);
    const documentId = transcriptDocumentId("s");
    const gapId = transcriptEntries(reduceAll(newTranscript("s"), inputs)).find((entry) => entry.kind === "gap")?.id ?? "";
    expect(await h.archive.addBookmark(documentId, captionBlockId("s", "seg-2"))).toEqual({ ok: false, failure: "not_bookmarkable" });
    expect(await h.archive.addBookmark(documentId, gapId)).toEqual({ ok: false, failure: "not_bookmarkable" });
    expect(await h.archive.addBookmark("captions-session:other", captionBlockId("s", "seg-1"))).toEqual({
      ok: false,
      failure: "not_found",
    });
    expect(await h.archive.addBookmark(documentId, captionBlockId("s", "seg-1"), "x".repeat(201))).toEqual({
      ok: false,
      failure: "invalid_label",
    });
    expect(await h.storage.bookmarks.listByDocument(documentId)).toEqual({ ok: true, value: [] });
  });

  it("answers panel commands with replies that echo the request and pass the protocol schema", async () => {
    const h = harness();
    await h.archive.initialize();
    await activeSession(h, [final("s", "seg-1", 0, 2, "Final.")]);
    const documentId = transcriptDocumentId("s");
    const reply = await handleArchiveCommand(h.archive, {
      type: "bookmark.create",
      protocolVersion: 1,
      requestId: 4,
      documentId,
      blockId: captionBlockId("s", "seg-1"),
      label: "   ",
    });
    expect(reply).toMatchObject({ type: "archive.transcript", requestId: 4, operation: "add-bookmark" });
    if (reply.type !== "archive.transcript") throw new Error("expected a transcript reply");
    expect(reply.transcript.bookmarks[0]).not.toHaveProperty("label"); // a blank label means none
    const refused = await handleArchiveCommand(h.archive, {
      type: "archive.open",
      protocolVersion: 1,
      requestId: 5,
      documentId: "captions-session:missing",
    });
    expect(refused).toEqual({
      type: "archive.failed",
      protocolVersion: 1,
      requestId: 5,
      operation: "open",
      documentId: "captions-session:missing",
      failure: "not_found",
    });
  });
});

describe("Recovery window from the persisted document (C-13)", () => {
  it("selects the same finalized captions and explicit gaps from the saved document as from the live view", async () => {
    const h = harness();
    await h.archive.initialize();
    const inputs: TranscriptInput[] = [
      final("s", "seg-1", 0, 4, "Too early."),
      final("s", "seg-2", 10, 15, "Ends exactly at the lower edge."),
      gap("s", 15, 20),
      final("s", "seg-3", 20, 40, "Inside."),
      final("s", "seg-4", 40, 60, "Ends at the boundary."),
      interim("s", "seg-5", 60, 62, "Provisional"),
    ];
    const state = reduceAll(newTranscript("s"), inputs);
    h.archive.sessionStarted("s", 1);
    h.archive.transcriptChanged(state);
    h.archive.sessionEnded("s", state);
    await idle(h.archive);
    const stored = await h.storage.documents.get(transcriptDocumentId("s"));
    if (!stored.ok || stored.value === undefined) throw new Error("expected a saved document");

    const boundary = 60; // latest finalized end; the window is [15, 60], both edges inclusive
    const live = selectRecoveryWindow(transcriptEntries(state), boundary).map((entry) => [entry.id, entry.kind]);
    const persisted = selectRecoveryWindow(recoveryItemsFromDocument(stored.value), boundary).map((item) => [item.id, item.kind]);
    expect(persisted).toEqual(live);
    expect(live.map(([, kind]) => kind)).toEqual(["caption", "gap", "caption", "caption"]);
    expect(live[0]?.[0]).toBe(captionBlockId("s", "seg-2"));
  });
});
