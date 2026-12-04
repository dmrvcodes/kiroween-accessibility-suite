// Export to Reader messages (Task 13) and the panel's export request bookkeeping.
import { createTransferBundle, serializeTransferBundle, type AccessibleDocument } from "@accessibility/core";
import { parseMessage } from "@accessibility/core/speech-protocol";
import { describe, expect, it } from "vitest";
import {
  beginExport,
  downloadFailed,
  EXPORT_PREPARING_TEXT,
  INITIAL_EXPORT_CLIENT,
  receiveExportFailed,
  receiveExportReady,
} from "../src/captions/export-requests";
import { panelCommandSchema, panelEventSchema } from "../src/protocol/runtime-messages";
import { MAX_EXPORT_BYTES } from "../src/transcript/transcript-export";

const document: AccessibleDocument = {
  schemaVersion: 1,
  id: "captions-session:s1",
  title: "Captions — Lesson — 2026-11-25 09:30 UTC",
  createdAt: "2026-11-25T09:30:00.000Z",
  updatedAt: "2026-11-25T09:31:00.000Z",
  blocks: [
    {
      id: "s1:caption:seg-1",
      kind: "caption",
      text: "Light energy.",
      source: { sourceUrl: "https://lessons.example/", sourceType: "transcript", startSeconds: 0, endSeconds: 2 },
    },
  ],
};

function json(resume: boolean, sourceApp: "captions" | "reader" = "captions"): string {
  const bundle = createTransferBundle({
    exportedAt: "2026-11-25T09:32:00.000Z",
    sourceApp,
    document,
    bookmarks: [],
    ...(resume ? { resumeTarget: { blockId: "s1:caption:seg-1" } } : {}),
  });
  if (!bundle.ok) throw new Error("fixture invalid");
  const serialized = serializeTransferBundle(bundle.value);
  if (!serialized.ok) throw new Error("fixture invalid");
  return serialized.value;
}

const ready = {
  type: "export.ready",
  protocolVersion: 1,
  requestId: 2,
  documentId: document.id,
  fileName: "captions-2026-11-25-lesson.kiro.json",
  json: json(true),
  resume: "included",
} as const;

describe("export messages in runtime protocol v1 (C-10, SF-10)", () => {
  it("accepts export.create with and without a resume block and rejects malformed requests", () => {
    const create = { type: "export.create", protocolVersion: 1, requestId: 1, documentId: document.id };
    expect(parseMessage(panelCommandSchema, create)).toEqual({ ok: true, value: create });
    const withResume = { ...create, resumeBlockId: "s1:caption:c1:seg-1" };
    expect(parseMessage(panelCommandSchema, withResume)).toEqual({ ok: true, value: withResume });
    expect(parseMessage(panelCommandSchema, { ...create, resumeBlockId: "" })).toMatchObject({ ok: false, rejection: "malformed" });
    expect(parseMessage(panelCommandSchema, { ...create, documentId: "" })).toMatchObject({ ok: false, rejection: "malformed" });
    const { requestId: _omitted, ...withoutRequest } = create;
    expect(parseMessage(panelCommandSchema, withoutRequest)).toMatchObject({ ok: false, rejection: "malformed" });
  });

  it("accepts a valid export.ready and validates the bundle it carries", () => {
    expect(parseMessage(panelEventSchema, ready)).toEqual({ ok: true, value: ready });
    expect(parseMessage(panelEventSchema, { ...ready, json: json(false), resume: "none" })).toMatchObject({ ok: true });
    const rejected = [
      { ...ready, json: "{ not json" },
      { ...ready, json: json(true).replace('"schemaVersion":1', '"schemaVersion":2') },
      { ...ready, documentId: "captions-session:other" },
      { ...ready, json: json(true, "reader") },
      { ...ready, resume: "none" }, // carries a resume target anyway
      { ...ready, json: json(false) }, // claims a resume target it does not carry
      { ...ready, fileName: "../captions-2026-11-25-lesson.kiro.json" },
      { ...ready, fileName: "captions-2026-11-25-Lesson.kiro.json" },
      { ...ready, fileName: "lesson.json" },
      { ...ready, json: " ".repeat(MAX_EXPORT_BYTES + 1) },
      // Within the UTF-16 bound but over 5 MB as UTF-8.
      { ...ready, json: "é".repeat(MAX_EXPORT_BYTES / 2 + 1) },
    ];
    for (const event of rejected) expect(parseMessage(panelEventSchema, event)).toMatchObject({ ok: false });
  });

  it("types export failures", () => {
    const failed = { type: "export.failed", protocolVersion: 1, requestId: 3, documentId: document.id, failure: "too_large" };
    expect(parseMessage(panelEventSchema, failed)).toEqual({ ok: true, value: failed });
    expect(parseMessage(panelEventSchema, { ...failed, failure: "disk_on_fire" })).toMatchObject({ ok: false });
  });
});

describe("panel export requests", () => {
  it("applies only the reply to the latest request and shows its text in the requesting section", () => {
    const first = beginExport(INITIAL_EXPORT_CLIENT, "live", document.id);
    expect(first.state.notice).toEqual({ origin: "live", severity: "info", text: EXPORT_PREPARING_TEXT });
    const second = beginExport(first.state, "recovery", document.id);
    const stale = receiveExportReady(second.state, { ...ready, requestId: first.requestId });
    expect(stale).toEqual({ state: second.state, download: null });
    const applied = receiveExportReady(second.state, { ...ready, requestId: second.requestId });
    expect(applied.download).toEqual({ fileName: ready.fileName, json: ready.json });
    expect(applied.state.pending).toBeNull();
    expect(applied.state.notice).toEqual({
      origin: "recovery",
      severity: "info",
      text: "Exported “captions-2026-11-25-lesson.kiro.json” to your downloads. Choose Copy for Reader, then Paste Captions transcript in Reader. You can also import the downloaded file. Reader will offer to continue from the caption you selected.",
    });
    const unavailable = receiveExportReady(second.state, { ...ready, requestId: second.requestId, resume: "unavailable" });
    expect(unavailable.state.notice?.text).toMatch(/was not in the saved transcript, so the file has no resume point\.$/u);
    // A late reply after it was applied is ignored.
    expect(receiveExportFailed(applied.state, { requestId: second.requestId, documentId: document.id, failure: "not_found" })).toBe(applied.state);
  });

  it("turns failures into error notices", () => {
    const begun = beginExport(INITIAL_EXPORT_CLIENT, "library", document.id);
    expect(receiveExportFailed(begun.state, { requestId: begun.requestId, documentId: document.id, failure: "too_large" }).notice).toEqual({
      origin: "library",
      severity: "error",
      text: "This transcript is larger than 5 MB, the largest file Reader imports. The transcript was not exported.",
    });
    expect(downloadFailed(begun.state, "library").notice).toEqual({
      origin: "library",
      severity: "error",
      text: "The browser did not create the transcript file. Try again.",
    });
  });
});
