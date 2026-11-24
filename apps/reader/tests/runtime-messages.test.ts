import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createOpenRequests, MAX_PENDING_OPEN_REQUESTS } from "../src/background/open-requests";
import {
  parseReaderMessage,
  readerOpenReplySchema,
  readerReadySchema,
  type ReaderOpenReply,
} from "../src/protocol/runtime-messages";
import { openFailureText, OPEN_FAILURES, resolveOpenRequest } from "../src/reader/open-request";

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-8091a2b3c4d5";
const OTHER_ID = "0a1b2c3d-4e5f-4a6b-9c7d-8e9fa0b1c2d3";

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
      { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: 42 },
      { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: null },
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
      parseReaderMessage(readerOpenReplySchema, { type: "reader.open", protocolVersion: 1, requestId: ID, sourceTabId: -1 }),
    ).toEqual({ ok: false, rejection: "invalid_message" });
  });
});

describe("open requests", () => {
  it("delivers each registered request once, then answers unknown_request", () => {
    const requests = createOpenRequests(counterIds());
    const message = requests.register(7);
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
    expect(requests.register(null).sourceTabId).toBeNull();
    expect(requests.register(-1).sourceTabId).toBeNull();
    fc.assert(
      fc.property(fc.option(fc.integer({ min: -5, max: 2 ** 31 }), { nil: null }), (tabId) => {
        const message = requests.register(tabId);
        expect(readerOpenReplySchema.safeParse(message).success).toBe(true);
      }),
    );
  });

  it("keeps at most the newest MAX_PENDING_OPEN_REQUESTS requests", () => {
    const requests = createOpenRequests(counterIds());
    const messages = Array.from({ length: MAX_PENDING_OPEN_REQUESTS + 1 }, (_, index) => requests.register(index));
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
    requests.register(42);
    const state = await resolveOpenRequest(`?request=${ID}`, (message) => {
      const answer = requests.answer(message);
      return Promise.resolve(answer.kind === "reply" ? answer.reply : undefined);
    });
    expect(state).toEqual({ status: "opened", sourceTabId: 42 });
  });

  it("treats a missing or malformed request parameter as a direct open without messaging", async () => {
    const send = () => Promise.reject(new Error("must not be called"));
    expect(await resolveOpenRequest("", send)).toEqual({ status: "direct" });
    expect(await resolveOpenRequest("?request=abc", send)).toEqual({ status: "direct" });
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
        Promise.resolve({ type: "reader.open", protocolVersion: 2, requestId: ID, sourceTabId: 1 }),
      ),
    ).toEqual({ status: "failed", failure: "unsupported_version" });
    expect(
      await resolveOpenRequest(search, () =>
        Promise.resolve({ type: "reader.open", protocolVersion: 1, requestId: OTHER_ID, sourceTabId: 1 }),
      ),
    ).toEqual({ status: "failed", failure: "invalid_response" });
    expect(await resolveOpenRequest(search, () => Promise.resolve({ type: "reader.open" }))).toEqual({
      status: "failed",
      failure: "invalid_response",
    });
  });

  it("has guidance text for every failure", () => {
    for (const failure of OPEN_FAILURES) expect(openFailureText(failure)).toMatch(/\.$/);
  });
});
