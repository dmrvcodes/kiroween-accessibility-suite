// Export to Reader (Task 13; C-10, C-12, C-13, SF-10): bundle construction, the archive export
// path with a real coordinator and Dexie storage (fake-indexeddb), exclusions, and the golden
// fixture that Reader's import test reads (fixtures/captions-export.kiro.json).
import "fake-indexeddb/auto";
import { readFileSync, writeFileSync } from "node:fs";
import { createApplicationStorage, type ApplicationStorage } from "@accessibility/browser";
import { deserializeTransferBundle, type AccessibleDocument, type Bookmark } from "@accessibility/core";
import { parseMessage } from "@accessibility/core/speech-protocol";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { handleExportCommand } from "../src/background/archive-commands";
import { panelCommandSchema, panelEventSchema, type OffscreenEvent, type OffscreenResult, type SessionSnapshot } from "../src/protocol/runtime-messages";
import { SessionCoordinator, type CoordinatorClock, type CoordinatorPorts } from "../src/session/session-coordinator";
import { createSessionMarkerStore } from "../src/transcript/session-markers";
import { ARCHIVE_SAVE_DELAY_MS, TranscriptArchive } from "../src/transcript/transcript-archive";
import {
  buildTransferExport,
  EXPORT_FILE_NAME_PATTERN,
  exportFileName,
  MAX_EXPORT_BYTES,
  MAX_FILE_NAME_TITLE_LENGTH,
} from "../src/transcript/transcript-export";
import { captionBlockId, transcriptDocumentId, type TranscriptEvent } from "../src/transcript/transcript-reducer";

const GOLDEN_URL = new URL("../../../fixtures/captions-export.kiro.json", import.meta.url);
const CREDENTIAL = "stream-credential-SECRET-7f3a";
const PROVISIONAL = "PROVISIONAL words that are not final";
const T0 = new Date("2026-11-24T09:00:00.000Z");

// ---- Harness (same shape as transcript-archive.test.ts) -----------------------------------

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

function memoryArea() {
  const items = new Map<string, unknown>();
  return {
    get: (key: string): Promise<Record<string, unknown>> => Promise.resolve(items.has(key) ? { [key]: structuredClone(items.get(key)) } : {}),
    set: (next: Record<string, unknown>): Promise<void> => {
      for (const [key, value] of Object.entries(next)) items.set(key, structuredClone(value));
      return Promise.resolve();
    },
  };
}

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
  getCredential = (): Promise<string | null> => Promise.resolve(CREDENTIAL);
  credentialRejected = (): Promise<void> => Promise.resolve();
  report = (error: unknown): void => {
    this.reported.push(error);
  };
}

let openStorages: ApplicationStorage[] = [];
afterEach(async () => {
  for (const storage of openStorages) storage.database.close();
  openStorages = [];
  await createApplicationStorage("kiroween-captions").database.delete();
});

function harness() {
  const storage = createApplicationStorage("kiroween-captions");
  openStorages.push(storage);
  const timers = new FakeTimers();
  const reported: unknown[] = [];
  let now = T0.getTime();
  let bookmarkIds = 0;
  const archive = new TranscriptArchive({
    documents: storage.documents,
    bookmarks: storage.bookmarks,
    markers: createSessionMarkerStore(memoryArea()),
    timers,
    // Deterministic: every read advances one second.
    clock: {
      now: () => {
        now += 1_000;
        return new Date(now);
      },
    },
    newBookmarkId: () => {
      bookmarkIds += 1;
      return `captions-bookmark-${String(bookmarkIds)}`;
    },
    describeTab: () => Promise.resolve({ url: "http://127.0.0.1:5173/?token=secret#t=3", title: "Demo lesson" }),
    publish: () => undefined,
    report: (error) => reported.push(error),
  });
  const ports = new Ports();
  const coordinator = new SessionCoordinator(ports, "ws://127.0.0.1:1/stream", { sink: archive, clock: timers });
  let seq = 0;
  const transcript = (event: TranscriptEvent): Promise<void> => {
    seq += 1;
    const message: OffscreenEvent = { target: "background", type: "offscreen.transcript", protocolVersion: 1, sessionId: event.sessionId, seq, event };
    return coordinator.handleOffscreenEvent(message);
  };
  const audioGap = (sessionId: string, startSeconds: number, endSeconds: number): Promise<void> => {
    seq += 1;
    return coordinator.handleOffscreenEvent({
      target: "background",
      type: "offscreen.audio-gap",
      protocolVersion: 1,
      sessionId,
      seq,
      gap: { reason: "buffer_overflow", startSeconds, endSeconds, firstSeq: 30, lastSeq: 45 },
    });
  };
  return { storage, timers, reported, archive, ports, coordinator, transcript, audioGap };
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

/** Sends `export.create` and parses the reply through the real runtime protocol. */
async function exportThroughProtocol(archive: TranscriptArchive, documentId: string, resumeBlockId?: string) {
  const command = parseMessage(panelCommandSchema, {
    type: "export.create",
    protocolVersion: 1,
    requestId: 4,
    documentId,
    ...(resumeBlockId === undefined ? {} : { resumeBlockId }),
  });
  if (!command.ok || command.value.type !== "export.create") throw new Error("export.create was rejected");
  const reply = parseMessage(panelEventSchema, await handleExportCommand(archive, command.value));
  if (!reply.ok) throw new Error(`export reply was rejected: ${reply.detail}`);
  return reply.value;
}

/** Every key used anywhere in a JSON value. */
function keysOf(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, keys);
  else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      keys.add(key);
      keysOf(item, keys);
    }
  }
  return keys;
}

const ALLOWED_KEYS = new Set([
  "format",
  "schemaVersion",
  "exportedAt",
  "sourceApp",
  "document",
  "id",
  "title",
  "createdAt",
  "updatedAt",
  "blocks",
  "kind",
  "text",
  "source",
  "sourceUrl",
  "sourceType",
  "startSeconds",
  "endSeconds",
  "bookmarks",
  "documentId",
  "blockId",
  "label",
  "resumeTarget",
]);

/**
 * The judged scenario: two finals, a dropped-audio gap, a bookmark, a reconnect (namespaced
 * segment `c1:seg-1`), provisional text still visible, and export from the recovery view with
 * the `c1:seg-1` caption selected, before its delayed save.
 */
async function goldenScenario() {
  const h = harness();
  await h.archive.initialize();
  await h.coordinator.start(7);
  const sessionId = "session-1";
  const documentId = transcriptDocumentId(sessionId);
  await h.transcript(interim(sessionId, "seg-1", 0.5, 1.5, "Welcome to"));
  await h.transcript(final(sessionId, "seg-1", 0.5, 2.4, "Welcome to the lesson on plants."));
  await h.audioGap(sessionId, 3, 7);
  await h.transcript(final(sessionId, "seg-2", 7.2, 9.8, "Plants turn light into chemical energy."));
  const bookmarked = await h.archive.addBookmark(documentId, captionBlockId(sessionId, "seg-2"), "Energy");
  expect(bookmarked.ok).toBe(true);
  // After a reconnect the offscreen document namespaces segment IDs of generation 1 (Task 10).
  await h.transcript(final(sessionId, "c1:seg-1", 12, 15.5, "Chlorophyll absorbs red and blue light."));
  await h.transcript(interim(sessionId, "c1:seg-2", 16, 17, PROVISIONAL));
  // The panel's recovery selection comes from the live snapshot entry (Task 9).
  const selected = h.ports.published.at(-1)?.transcript.entries.find((entry) => entry.kind === "caption" && entry.segmentId === "c1:seg-1");
  if (selected === undefined) throw new Error("selected caption missing from the live view");
  expect(h.timers.pending).toBe(1); // c1:seg-1 is not saved yet
  const reply = await exportThroughProtocol(h.archive, documentId, selected.id);
  return { h, documentId, selectedId: selected.id, reply };
}

// ---- Bundle construction -------------------------------------------------------------------

const SOURCE = { sourceUrl: "http://127.0.0.1:5173/", sourceType: "transcript" } as const;
const doc: AccessibleDocument = {
  schemaVersion: 1,
  id: "captions-session:s1",
  title: "Captions — Demo lesson — 2026-11-24 09:00 UTC",
  createdAt: "2026-11-24T09:00:00.000Z",
  updatedAt: "2026-11-24T09:01:00.000Z",
  blocks: [
    { id: "s1:caption:seg-1", kind: "caption", text: "One.", source: { ...SOURCE, startSeconds: 0, endSeconds: 2 } },
    { id: "s1:gap:2-4", kind: "gap", text: "Audio unavailable from 0:02 to 0:04", source: { ...SOURCE, startSeconds: 2, endSeconds: 4 } },
    { id: "s1:caption:c1:seg-1", kind: "caption", text: "Two.", source: { ...SOURCE, startSeconds: 4, endSeconds: 6 } },
  ],
};
const bookmark = (id: string, blockId: string, documentId = doc.id): Bookmark => ({ id, documentId, blockId, createdAt: "2026-11-24T09:02:00.000Z" });

describe("buildTransferExport (C-10, C-13, SF-10)", () => {
  it("exports eligible bookmarks only and keeps the document's block order", () => {
    const result = buildTransferExport({
      document: doc,
      bookmarks: [bookmark("b1", "s1:caption:seg-1"), bookmark("b2", "s1:caption:gone"), bookmark("b3", "s1:caption:seg-1", "other")],
      exportedAt: new Date("2026-11-24T09:05:00.000Z"),
    });
    if (!result.ok) throw new Error(result.failure);
    expect(result.value.bundle.bookmarks.map((b) => b.id)).toEqual(["b1"]);
    expect(result.value.omittedBookmarkCount).toBe(1); // the foreign bookmark is not this document's
    expect(result.value.bundle.document.blocks.map((block) => block.id)).toEqual(doc.blocks.map((block) => block.id));
    expect(result.value.bundle).not.toHaveProperty("preferences");
    expect(result.value.resume).toBe("none");
    expect(result.value.bundle).not.toHaveProperty("resumeTarget");
    expect(deserializeTransferBundle(result.value.json)).toEqual({ ok: true, value: result.value.bundle });
  });

  it("includes a caption as the resume target, and leaves out a missing block or a gap", () => {
    const at = new Date("2026-11-24T09:05:00.000Z");
    const included = buildTransferExport({ document: doc, bookmarks: [], resumeBlockId: "s1:caption:c1:seg-1", exportedAt: at });
    expect(included.ok && included.value.resume).toBe("included");
    expect(included.ok && included.value.bundle.resumeTarget).toEqual({ blockId: "s1:caption:c1:seg-1" });
    for (const resumeBlockId of ["s1:caption:seg-9", "s1:gap:2-4"]) {
      const left = buildTransferExport({ document: doc, bookmarks: [], resumeBlockId, exportedAt: at });
      expect(left.ok && left.value.resume).toBe("unavailable");
      expect(left.ok && "resumeTarget" in left.value.bundle).toBe(false);
    }
  });

  it("refuses a bundle over Reader's 5 MB import limit", () => {
    expect(MAX_EXPORT_BYTES).toBe(5 * 1024 * 1024);
    const exact = buildTransferExport({ document: doc, bookmarks: [], exportedAt: new Date("2026-11-24T09:05:00.000Z") });
    if (!exact.ok) throw new Error(exact.failure);
    const limit = exact.value.byteLength;
    expect(buildTransferExport({ document: doc, bookmarks: [], exportedAt: new Date("2026-11-24T09:05:00.000Z"), maxBytes: limit }).ok).toBe(true);
    expect(
      buildTransferExport({ document: doc, bookmarks: [], exportedAt: new Date("2026-11-24T09:05:00.000Z"), maxBytes: limit - 1 }),
    ).toEqual({ ok: false, failure: "too_large", byteLength: limit });
    // Bytes, not UTF-16 units: "é" is two bytes in UTF-8.
    const accented = { ...doc, blocks: [{ ...doc.blocks[0]!, text: "é".repeat(100) }] };
    const result = buildTransferExport({ document: accented, bookmarks: [], exportedAt: new Date("2026-11-24T09:05:00.000Z") });
    const extraBytes = (value: { byteLength: number; json: string }): number => value.byteLength - value.json.length;
    expect(result.ok && extraBytes(result.value) - extraBytes(exact.value)).toBe(100);
  });

  it("names files captions-<date>-<short title>.kiro.json with only safe characters", () => {
    const at = new Date("2026-11-24T23:59:00.000Z");
    expect(exportFileName("Captions — Demo lesson — 2026-11-24 09:00 UTC", at)).toBe("captions-2026-11-24-demo-lesson.kiro.json");
    expect(exportFileName("Captions — Photosynthèse : leçon 1/2 — 2026-11-24 09:00 UTC", at)).toBe("captions-2026-11-24-photosynthese-lecon-1-2.kiro.json");
    expect(exportFileName("Captions — ../../etc/passwd — 2026-11-24 09:00 UTC", at)).toBe("captions-2026-11-24-etc-passwd.kiro.json");
    expect(exportFileName("Captions — 📚🎧 — unknown time", at)).toBe("captions-2026-11-24-transcript.kiro.json");
    expect(exportFileName("Something else", at)).toBe("captions-2026-11-24-something-else.kiro.json");
    const long = exportFileName(`Captions — ${"word ".repeat(30)} — 2026-11-24 09:00 UTC`, at);
    expect(long.length).toBeLessThanOrEqual("captions-2026-11-24-".length + MAX_FILE_NAME_TITLE_LENGTH + ".kiro.json".length);
    expect(long).toMatch(/^captions-2026-11-24-word-word.*[a-z]\.kiro\.json$/u);
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 120 }), fc.integer({ min: 0, max: 4_102_444_800_000 }), (title, ms) => {
        const name = exportFileName(title, new Date(ms));
        expect(name).toMatch(EXPORT_FILE_NAME_PATTERN);
        expect(name).not.toMatch(/[/\\]/u);
      }),
      { numRuns: 300 },
    );
  });
});

// ---- Archive export path -------------------------------------------------------------------

describe("exporting from the archive (C-10, C-12, C-13)", () => {
  it("exports the active session from the recovery selection with a namespaced resume target, after flushing", async () => {
    const { h, documentId, selectedId, reply } = await goldenScenario();
    expect(selectedId).toBe("session-1:caption:c1:seg-1");
    if (reply.type !== "export.ready") throw new Error(`expected export.ready, got ${reply.type}`);
    expect(reply.resume).toBe("included");
    expect(reply.fileName).toBe("captions-2026-11-24-demo-lesson.kiro.json");
    const bundle = deserializeTransferBundle(reply.json);
    if (!bundle.ok) throw new Error("bundle invalid");
    expect(bundle.value.sourceApp).toBe("captions");
    expect(bundle.value.resumeTarget).toEqual({ blockId: selectedId });
    expect(bundle.value.document.blocks.map((block) => [block.id, block.kind])).toEqual([
      ["session-1:caption:seg-1", "caption"],
      ["session-1:gap:3-7", "gap"],
      ["session-1:caption:seg-2", "caption"],
      ["session-1:caption:c1:seg-1", "caption"],
    ]);
    expect(bundle.value.document.blocks.every((block) => block.source.sourceUrl === "http://127.0.0.1:5173/")).toBe(true);
    expect(bundle.value.bookmarks.map((b) => [b.blockId, b.label])).toEqual([["session-1:caption:seg-2", "Energy"]]);
    // Flushed: the selected caption was written before export, without waiting for the timer.
    expect(h.timers.pending).toBe(0);
    const stored = await h.storage.documents.get(documentId);
    expect(stored.ok && stored.value?.blocks.map((block) => block.id)).toContain(selectedId);
  });

  it("never exports provisional text, credentials, audio metadata or unlisted fields", async () => {
    const { h, reply } = await goldenScenario();
    if (reply.type !== "export.ready") throw new Error("expected export.ready");
    expect(reply.json).not.toContain(PROVISIONAL);
    expect(reply.json).not.toContain("c1:seg-2");
    expect(reply.json).not.toContain(CREDENTIAL);
    expect(reply.json).not.toContain("stream-id");
    expect(reply.json).not.toContain("token=secret");
    expect(reply.json).not.toMatch(/firstSeq|lastSeq|audio\.frame|byteLength|sampleRate|pcm/iu);
    expect([...keysOf(JSON.parse(reply.json))].filter((key) => !ALLOWED_KEYS.has(key))).toEqual([]);
    expect(h.reported.map(String).join(" ")).not.toContain("Chlorophyll");
  });

  it("exports a completed saved session, and without a resume target when the selected block is missing", async () => {
    const h = harness();
    await h.archive.initialize();
    await h.coordinator.start(7);
    await h.transcript(final("session-1", "seg-1", 0, 2, "Saved caption."));
    await h.coordinator.stop("session-1");
    const documentId = transcriptDocumentId("session-1");
    const plain = await exportThroughProtocol(h.archive, documentId);
    if (plain.type !== "export.ready") throw new Error("expected export.ready");
    expect(plain.resume).toBe("none");
    const missing = await exportThroughProtocol(h.archive, documentId, captionBlockId("session-1", "seg-7"));
    if (missing.type !== "export.ready") throw new Error("expected export.ready");
    expect(missing.resume).toBe("unavailable");
    const bundle = deserializeTransferBundle(missing.json);
    expect(bundle.ok && bundle.value.document.blocks.map((block) => block.text)).toEqual(["Saved caption."]);
    expect(bundle.ok && "resumeTarget" in bundle.value).toBe(false);
  });

  it("reports an unknown transcript as not_found", async () => {
    const h = harness();
    await h.archive.initialize();
    expect(await exportThroughProtocol(h.archive, "captions-session:none")).toMatchObject({ type: "export.failed", failure: "not_found", requestId: 4 });
  });

  it("produces the golden fixture that Reader imports", async () => {
    const { h, reply } = await goldenScenario();
    if (reply.type !== "export.ready") throw new Error("expected export.ready");
    h.timers.advanceBy(ARCHIVE_SAVE_DELAY_MS);
    if (process.env.UPDATE_GOLDEN === "1") writeFileSync(GOLDEN_URL, `${reply.json}\n`, "utf8");
    expect(readFileSync(GOLDEN_URL, "utf8")).toBe(`${reply.json}\n`);
  });
});
