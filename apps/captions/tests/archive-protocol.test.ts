import type { AccessibleDocument } from "@accessibility/core";
import { parseMessage } from "@accessibility/core/speech-protocol";
import { describe, expect, it } from "vitest";
import {
  beginRequest,
  closeTranscript,
  INITIAL_ARCHIVE_CLIENT,
  receiveFailure,
  receiveTranscript,
} from "../src/captions/archive-requests";
import { panelCommandSchema, panelEventSchema } from "../src/protocol/runtime-messages";
import { MAX_LISTED_SESSIONS, type OpenedTranscript } from "../src/transcript/archive-view";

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
const bookmark = { id: "b1", documentId: document.id, blockId: "s1:caption:seg-1", createdAt: "2026-11-25T09:32:00.000Z" };
const transcript: OpenedTranscript = { document, bookmarks: [bookmark], status: "completed" };

describe("saved-transcript messages in runtime protocol v1 (C-7, C-8)", () => {
  it("accepts the archive commands and rejects missing request IDs and oversized labels", () => {
    const open = { type: "archive.open", protocolVersion: 1, requestId: 0, documentId: document.id };
    const create = { type: "bookmark.create", protocolVersion: 1, requestId: 1, documentId: document.id, blockId: "s1:caption:seg-1", label: "Key" };
    const remove = { type: "bookmark.remove", protocolVersion: 1, requestId: 2, documentId: document.id, bookmarkId: "b1" };
    for (const command of [open, create, remove]) expect(parseMessage(panelCommandSchema, command)).toEqual({ ok: true, value: command });
    const { requestId: _omitted, ...withoutRequest } = open;
    expect(parseMessage(panelCommandSchema, withoutRequest)).toMatchObject({ ok: false, rejection: "malformed" });
    expect(parseMessage(panelCommandSchema, { ...create, label: "x".repeat(801) })).toMatchObject({ ok: false, rejection: "malformed" });
    expect(parseMessage(panelCommandSchema, { ...open, documentId: "" })).toMatchObject({ ok: false, rejection: "malformed" });
  });

  it("validates opened transcripts with the shared document and bookmark schemas", () => {
    const event = { type: "archive.transcript", protocolVersion: 1, requestId: 3, operation: "open", transcript };
    expect(parseMessage(panelEventSchema, event)).toEqual({ ok: true, value: event });
    const duplicateBlocks = { ...document, blocks: [document.blocks[0], document.blocks[0]] };
    expect(parseMessage(panelEventSchema, { ...event, transcript: { ...transcript, document: duplicateBlocks } })).toMatchObject({
      ok: false,
    });
    const foreign = { ...bookmark, documentId: "captions-session:other" };
    expect(parseMessage(panelEventSchema, { ...event, transcript: { ...transcript, bookmarks: [foreign] } })).toMatchObject({ ok: false });
    expect(parseMessage(panelEventSchema, { ...event, transcript: { ...transcript, extra: 1, status: "unknown" } })).toMatchObject({
      ok: false,
    });
  });

  it("bounds the archive snapshot and types failures", () => {
    const summary = {
      documentId: document.id,
      title: document.title,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      captionCount: 1,
      gapCount: 0,
      lastEndSeconds: 2,
      status: "interrupted",
    };
    const snapshot = {
      type: "archive.snapshot",
      protocolVersion: 1,
      archive: { sessions: [summary], omittedSessionCount: 0, saveIssue: "storage_quota_exceeded", listIssue: null },
    };
    expect(parseMessage(panelEventSchema, snapshot)).toEqual({ ok: true, value: snapshot });
    const tooMany = { ...snapshot, archive: { ...snapshot.archive, sessions: Array.from({ length: MAX_LISTED_SESSIONS + 1 }, () => summary) } };
    expect(parseMessage(panelEventSchema, tooMany)).toMatchObject({ ok: false, rejection: "malformed" });
    const failed = {
      type: "archive.failed",
      protocolVersion: 1,
      requestId: 9,
      operation: "add-bookmark",
      documentId: document.id,
      failure: "not_bookmarkable",
    };
    expect(parseMessage(panelEventSchema, failed)).toEqual({ ok: true, value: failed });
    expect(parseMessage(panelEventSchema, { ...failed, failure: "disk_on_fire" })).toMatchObject({ ok: false });
  });
});

describe("panel stale-response guard for saved transcripts", () => {
  it("applies only the reply to the latest request for the document that is still open", () => {
    const first = beginRequest(INITIAL_ARCHIVE_CLIENT, "open", document.id);
    const second = beginRequest(first.state, "open", document.id);
    const stale = receiveTranscript(second.state, { requestId: first.requestId, operation: "open", transcript });
    expect(stale).toBe(second.state);
    const current = receiveTranscript(second.state, { requestId: second.requestId, operation: "open", transcript });
    expect(current.opened).toBe(transcript);

    const adding = beginRequest(current, "add-bookmark", document.id);
    const closed = closeTranscript(adding.state);
    expect(receiveTranscript(closed, { requestId: adding.requestId, operation: "add-bookmark", transcript })).toBe(closed);
    const added = receiveTranscript(adding.state, { requestId: adding.requestId, operation: "add-bookmark", transcript });
    expect(added.notice).toEqual({ severity: "info", text: "Bookmark added." });
  });

  it("keeps the shown transcript when opening another one fails", () => {
    const opened = receiveTranscript(beginRequest(INITIAL_ARCHIVE_CLIENT, "open", document.id).state, {
      requestId: 0,
      operation: "open",
      transcript,
    });
    const other = beginRequest(opened, "open", "captions-session:gone");
    const failed = receiveFailure(other.state, {
      requestId: other.requestId,
      operation: "open",
      documentId: "captions-session:gone",
      failure: "not_found",
    });
    expect(failed.openDocumentId).toBe(document.id);
    expect(failed.opened).toBe(transcript);
    expect(failed.notice?.severity).toBe("error");
  });
});
