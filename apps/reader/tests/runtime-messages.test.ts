import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createOpenRequests, MAX_PENDING_OPEN_REQUESTS } from "../src/background/open-requests";
import {
  parseReaderMessage,
  readerOpenReplySchema,
  readerReadySchema,
  type ReaderOpenReply,
} from "../src/protocol/runtime-messages";
import { EXTRACTION_ERRORS } from "../src/extraction/contract";
import { extractionFailureText, openFailureText, OPEN_FAILURES, readerSearch, resolveOpenRequest } from "../src/reader/open-request";
import type { ReaderContent } from "../src/protocol/runtime-messages";

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-8091a2b3c4d5";
const OTHER_ID = "0a1b2c3d-4e5f-4a6b-9c7d-8e9fa0b1c2d3";

const NO_CONTENT: ReaderContent = { status: "failed", error: "no_readable_content" };
const DOCUMENT = {
  schemaVersion: 1,
  id: "doc-1",
  title: "Lesson",
  createdAt: "2026-11-24T08:00:00.000Z",
  updatedAt: "2026-11-24T08:00:00.000Z",
  blocks: [{ id: "doc-1:1", kind: "heading", level: 1, text: "Lesson", source: { sourceUrl: "https://lesson.example/", sourceType: "web-page" } }],
} as const;
const READY: ReaderContent = { status: "ready", choices: [{ mode: "article", document: DOCUMENT }] };

function counterIds(): () => string {
  let next = 0;
  return () => `00000000-0000-4000-8000-${(next++).toString(16).padStart(12, "0")}`;
}

describe("Reader runtime message schemas", () => {
  it("accepts a well-formed ready message and open replies", () => {
    expect(parseReaderMessage(readerReadySchema, { type: "reader.ready", protocolVersion: 1, requestId: ID })).toEqual({
      ok: true,
      value: { type: "reader.ready", protocolVersion: 1, requestId: ID },
    });
    const replies: ReaderOpenReply[] = [
      { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: 42, content: READY },
      { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: null, content: NO_CONTENT },
      { type: "reader.open-failed", protocolVersion: 1, requestId: ID, reason: "unknown_request" },
    ];
    for (const reply of replies) expect(parseReaderMessage(readerOpenReplySchema, reply)).toEqual({ ok: true, value: reply });
  });

  it("reports a different protocol version separately from a malformed message", () => {
    expect(parseReaderMessage(readerReadySchema, { type: "reader.ready", protocolVersion: 2, requestId: ID })).toEqual({
      ok: false,
      rejection: "unsupported_version",
    });
    for (const raw of [
      null,
      "reader.ready",
      { type: "reader.ready", protocolVersion: 1 },
      { type: "reader.ready", protocolVersion: 1, requestId: "not-a-uuid" },
      { type: "reader.ready", protocolVersion: 1, requestId: ID, extra: true },
      { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: -1 },
      { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: 1.5 },
    ]) {
      expect(parseReaderMessage(readerReadySchema, raw)).toEqual({ ok: false, rejection: "invalid_message" });
    }
    expect(
      parseReaderMessage(readerOpenReplySchema, { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: -1, content: NO_CONTENT }),
    ).toEqual({ ok: false, rejection: "invalid_message" });
  });

  it("rejects open replies whose content is missing, empty, duplicated or carries HTML", () => {
    const open = (content: unknown) => ({ type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: 1, content });
    const block = DOCUMENT.blocks[0];
    for (const content of [
      undefined,
      { status: "failed", error: "teapot" },
      { status: "ready", choices: [] },
      { status: "ready", choices: [{ mode: "article", document: { ...DOCUMENT, blocks: [] } }] },
      { status: "ready", choices: [{ mode: "article", document: DOCUMENT }, { mode: "article", document: DOCUMENT }] },
      { status: "ready", choices: [{ mode: "article", document: { ...DOCUMENT, blocks: [{ ...block, html: "<img onerror=x>" }] } }] },
      { status: "ready", choices: [{ mode: "article", document: { ...DOCUMENT, blocks: [{ ...block, links: [{ text: "x", href: "javascript:alert(1)" }] }] } }] },
      { status: "ready", choices: [{ mode: "page", document: DOCUMENT }] },
    ]) {
      expect(parseReaderMessage(readerOpenReplySchema, open(content))).toEqual({ ok: false, rejection: "invalid_message" });
    }
  });
});

describe("open requests", () => {
  it("delivers each registered request once, then answers unknown_request", () => {
    const requests = createOpenRequests(counterIds());
    const message = requests.register(7, NO_CONTENT);
    const ready = { type: "reader.ready", protocolVersion: 1, requestId: message.requestId };
    expect(requests.answer(ready)).toEqual({ kind: "reply", reply: message });
    expect(requests.answer(ready)).toEqual({
      kind: "reply",
      reply: { type: "reader.open-failed", protocolVersion: 1, requestId: message.requestId, reason: "unknown_request" },
    });
  });

  it("ignores non-Reader messages and rejects invalid Reader messages", () => {
    const requests = createOpenRequests(counterIds());
    expect(requests.answer({ type: "offscreen.start" })).toEqual({ kind: "ignored" });
    expect(requests.answer(undefined)).toEqual({ kind: "ignored" });
    expect(requests.answer({ type: "reader.ready", protocolVersion: 3, requestId: ID })).toEqual({
      kind: "rejected",
      rejection: "unsupported_version",
    });
  });

  it("stores a missing or invalid tab ID as null and every reply validates", () => {
    const requests = createOpenRequests(counterIds());
    expect(requests.register(null, NO_CONTENT).sourceTabId).toBeNull();
    expect(requests.register(-1, NO_CONTENT).sourceTabId).toBeNull();
    fc.assert(
      fc.property(fc.option(fc.integer({ min: -5, max: 2 ** 31 }), { nil: null }), (tabId) => {
        const message = requests.register(tabId, READY);
        expect(readerOpenReplySchema.safeParse(message).success).toBe(true);
      }),
    );
  });

  it("keeps at most the newest MAX_PENDING_OPEN_REQUESTS requests", () => {
    const requests = createOpenRequests(counterIds());
    const messages = Array.from({ length: MAX_PENDING_OPEN_REQUESTS + 1 }, (_, index) => requests.register(index, NO_CONTENT));
    const answer = (requestId: string) => requests.answer({ type: "reader.ready", protocolVersion: 1, requestId });
    expect(answer(messages[0]!.requestId)).toMatchObject({ reply: { type: "reader.open-failed" } });
    expect(answer(messages[MAX_PENDING_OPEN_REQUESTS]!.requestId)).toEqual({
      kind: "reply",
      reply: messages[MAX_PENDING_OPEN_REQUESTS],
    });
  });
});

describe("resolveOpenRequest", () => {
  it("completes the handshake with the background's open requests", async () => {
    const requests = createOpenRequests(() => ID);
    requests.register(42, READY);
    const state = await resolveOpenRequest(`?request=${ID}`, (message) => {
      const answer = requests.answer(message);
      return Promise.resolve(answer.kind === "reply" ? answer.reply : undefined);
    });
    expect(state).toEqual({ status: "opened", sourceTabId: 42, content: READY });
  });

  it("treats a missing or malformed request parameter as a direct open without messaging", async () => {
    const send = () => Promise.reject(new Error("must not be called"));
    expect(await resolveOpenRequest("", send)).toEqual({ status: "direct" });
    expect(await resolveOpenRequest("?request=abc", send)).toEqual({ status: "direct" });
  });

  it("opens a saved document from ?document=<id> without messaging and round-trips the ID", async () => {
    const send = () => Promise.reject(new Error("must not be called"));
    const id = "doc 1/ü&x";
    expect(readerSearch(id)).toBe("?document=doc+1%2F%C3%BC%26x");
    expect(await resolveOpenRequest(readerSearch(id), send)).toEqual({ status: "saved", documentId: id });
    expect(readerSearch(null)).toBe("");
    expect(await resolveOpenRequest("?document=%20", send)).toEqual({ status: "direct" });
    expect(await resolveOpenRequest(`?document=${"x".repeat(201)}`, send)).toEqual({ status: "direct" });
  });

  it("maps each failure to a typed state", async () => {
    const search = `?request=${ID}`;
    expect(await resolveOpenRequest(search, () => Promise.reject(new Error("Receiving end does not exist.")))).toEqual({
      status: "failed",
      failure: "no_response",
    });
    expect(await resolveOpenRequest(search, () => Promise.resolve(undefined))).toEqual({ status: "failed", failure: "no_response" });
    expect(
      await resolveOpenRequest(search, () =>
        Promise.resolve({ type: "reader.open-failed", protocolVersion: 1, requestId: ID, reason: "unknown_request" }),
      ),
    ).toEqual({ status: "failed", failure: "unknown_request" });
    expect(
      await resolveOpenRequest(search, () =>
        Promise.resolve({ type: "reader.open", protocolVersion: 2, requestId: ID, sourceTabId: 1, content: NO_CONTENT }),
      ),
    ).toEqual({ status: "failed", failure: "unsupported_version" });
    expect(
      await resolveOpenRequest(search, () =>
        Promise.resolve({ type: "reader.open", protocolVersion: 1, requestId: OTHER_ID, sourceTabId: 1, content: NO_CONTENT }),
      ),
    ).toEqual({ status: "failed", failure: "invalid_response" });
    expect(await resolveOpenRequest(search, () => Promise.resolve({ type: "reader.open" }))).toEqual({
      status: "failed",
      failure: "invalid_response",
    });
  });

  it("has guidance text for every failure", () => {
    for (const failure of OPEN_FAILURES) expect(openFailureText(failure)).toMatch(/\.$/);
    for (const error of EXTRACTION_ERRORS) expect(extractionFailureText(error)).toMatch(/toolbar button again\.$/);
  });
});
