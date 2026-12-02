import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { gatewayClientMessageSchema, gatewayServerMessageSchema, parseMessage } from "@accessibility/core/speech-protocol";
import { terminalReasonSchema } from "../src/protocol/common";
import {
  offscreenCommandSchema,
  offscreenEventSchema,
  offscreenResponseSchema,
  panelCommandSchema,
  panelEventSchema,
  type SessionSnapshot,
} from "../src/protocol/runtime-messages";
import type { TerminalReason } from "../src/session/session-state";

const snapshot: SessionSnapshot = {
  state: { phase: "streaming", sessionId: "s1", tabId: 3 },
  transcript: {
    sessionId: "s1",
    interim: [],
    entries: [
      { kind: "caption", id: "s1:caption:seg-1", segmentId: "seg-1", revision: 2, text: "Hello.", range: { startSeconds: 0, endSeconds: 1 } },
      {
        kind: "gap",
        id: "s1:gap:1-2.5",
        text: "Audio unavailable from 0:01 to 0:03",
        range: { startSeconds: 1, endSeconds: 2.5 },
        reasons: ["buffer_overflow"],
      },
    ],
    omittedEntryCount: 0,
  },
};
const transcriptEvent = {
  type: "final",
  sessionId: "s1",
  segmentId: "seg-1",
  revision: 2,
  text: "Hello.",
  range: { startSeconds: 0, endSeconds: 1 },
} as const;

/** One valid v1 message per boundary, and the schema that must accept it. */
const valid: readonly (readonly [string, z.ZodType<unknown>, Readonly<Record<string, unknown>>])[] = [
  ["panel command", panelCommandSchema, { type: "session.stop", protocolVersion: 1, sessionId: "s1" }],
  ["panel event", panelEventSchema, { type: "session.snapshot", protocolVersion: 1, snapshot }],
  [
    "offscreen command",
    offscreenCommandSchema,
    { target: "offscreen", type: "offscreen.start", protocolVersion: 1, sessionId: "s1", streamId: "x", gatewayUrl: "ws://h", credential: "c" },
  ],
  ["offscreen response", offscreenResponseSchema, { protocolVersion: 1, ok: true }],
  [
    "offscreen event",
    offscreenEventSchema,
    { target: "background", type: "offscreen.transcript", protocolVersion: 1, sessionId: "s1", seq: 0, event: transcriptEvent },
  ],
  [
    "gateway client message",
    gatewayClientMessageSchema,
    { type: "audio.frame", protocolVersion: 1, sessionId: "s1", seq: 0, byteLength: 10, startSample: 0, sampleCount: 5 },
  ],
  [
    "gateway server message",
    gatewayServerMessageSchema,
    { type: "transcript", protocolVersion: 1, seq: 1, sessionId: "s1", event: transcriptEvent },
  ],
];
const sample = (index: number): Readonly<Record<string, unknown>> => {
  const entry = valid[index];
  if (entry === undefined) throw new Error("no sample");
  return entry[2];
};

describe("protocol v1 schemas at every boundary (C-2, C-3, C-4)", () => {
  for (const [name, schema, message] of valid) {
    it(`${name}: accepts v1, rejects other versions and malformed payloads`, () => {
      expect(parseMessage(schema, message)).toEqual({ ok: true, value: message });
      expect(parseMessage(schema, { ...message, protocolVersion: 2 })).toMatchObject({
        ok: false,
        rejection: "unsupported_version",
      });
      const { protocolVersion: _omitted, ...unversioned } = message;
      expect(parseMessage(schema, unversioned)).toMatchObject({ ok: false, rejection: "malformed" });
      expect(parseMessage(schema, { ...message, type: 5, ok: "yes" })).toMatchObject({ ok: false, rejection: "malformed" });
      expect(parseMessage(schema, null)).toMatchObject({ ok: false, rejection: "malformed" });
      expect(parseMessage(schema, "text")).toMatchObject({ ok: false, rejection: "malformed" });
    });
  }

  it("never puts message values into rejection details", () => {
    const result = parseMessage(offscreenEventSchema, {
      target: "background",
      type: "offscreen.transcript",
      protocolVersion: 1,
      sessionId: "s1",
      seq: -1,
      event: { ...transcriptEvent, text: 42 },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.detail).toContain("seq");
      expect(result.detail).toContain("event.text");
      expect(result.detail).not.toContain("Hello");
    }
  });

  it("requires sequence numbers, segment IDs and revisions where they are defined", () => {
    const base = sample(4);
    expect(offscreenEventSchema.safeParse({ ...base, seq: 1.5 }).success).toBe(false);
    expect(offscreenEventSchema.safeParse({ ...base, event: { ...transcriptEvent, segmentId: "" } }).success).toBe(false);
    expect(offscreenEventSchema.safeParse({ ...base, event: { ...transcriptEvent, revision: -1 } }).success).toBe(false);
    expect(
      offscreenEventSchema.safeParse({ ...base, event: { ...transcriptEvent, range: { startSeconds: 2, endSeconds: 1 } } }).success,
    ).toBe(false);
  });

  it("rejects a transcript event whose session differs from its envelope (stale session)", () => {
    expect(offscreenEventSchema.safeParse({ ...sample(4), sessionId: "s2" }).success).toBe(false);
    expect(gatewayServerMessageSchema.safeParse({ ...sample(6), sessionId: "s2" }).success).toBe(false);
  });

  it("rejects oversized and empty audio frame headers", () => {
    const header = sample(5);
    expect(gatewayClientMessageSchema.safeParse({ ...header, byteLength: 0 }).success).toBe(false);
    expect(gatewayClientMessageSchema.safeParse({ ...header, byteLength: 1024 * 1024 + 1 }).success).toBe(false);
    expect(gatewayClientMessageSchema.safeParse({ ...header, byteLength: 8 }).success).toBe(false);
  });

  it("validates timing-only audio gap events without carrying PCM", () => {
    const gap = {
      target: "background",
      type: "offscreen.audio-gap",
      protocolVersion: 1,
      sessionId: "s1",
      seq: 1,
      gap: { reason: "buffer_overflow", startSeconds: 1, endSeconds: 2, firstSeq: 4, lastSeq: 8 },
    };
    expect(offscreenEventSchema.parse(gap)).toEqual(gap);
    expect(offscreenEventSchema.safeParse({ ...gap, gap: { ...gap.gap, endSeconds: 0 } }).success).toBe(false);
    expect(JSON.stringify(gap)).not.toContain("pcm");
  });
});

describe("typed terminal reasons (C-2, C-12)", () => {
  const reasons: TerminalReason[] = [
    { kind: "user_stop" },
    { kind: "tab_closed" },
    { kind: "capture_ended" },
    ...(
      [
        "capture_denied",
        "unsupported_tab",
        "capture_unavailable",
        "socket_failed",
        "protocol_mismatch",
        "startup_failed",
        "cleanup_failed",
      ] as const
    ).map((code): TerminalReason => ({ kind: "error", failure: { code, diagnostic: `d-${code}` } })),
  ];

  it("round-trip through JSON and the schema unchanged", () => {
    for (const reason of reasons) {
      expect(terminalReasonSchema.parse(JSON.parse(JSON.stringify(reason)))).toEqual(reason);
    }
    const stopped: SessionSnapshot = { state: { phase: "stopped", reason: reasons[9] ?? null }, transcript: snapshot.transcript };
    const message = { type: "session.snapshot", protocolVersion: 1, snapshot: stopped };
    expect(panelEventSchema.parse(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });

  it("reject unknown kinds and failure codes", () => {
    expect(terminalReasonSchema.safeParse({ kind: "paused" }).success).toBe(false);
    expect(terminalReasonSchema.safeParse({ kind: "error", failure: { code: "nope", diagnostic: "" } }).success).toBe(false);
  });

  it("gateway stream.end reasons are typed", () => {
    const end = { type: "stream.end", protocolVersion: 1, seq: 0, sessionId: null, reason: { code: "bad_sequence", message: "m" } };
    expect(gatewayServerMessageSchema.safeParse(end).success).toBe(true);
    expect(gatewayServerMessageSchema.safeParse({ ...end, reason: { code: "whatever", message: "m" } }).success).toBe(false);
  });

  it("accepts an optional boolean waking flag on a requesting snapshot (Task 15.c)", () => {
    const message = (state: Record<string, unknown>) => ({
      type: "session.snapshot",
      protocolVersion: 1,
      snapshot: { ...snapshot, state },
    });
    const requesting = { phase: "requesting", sessionId: "s1", tabId: 3 };
    for (const state of [requesting, { ...requesting, waking: true }, { ...requesting, waking: false }]) {
      const wire = message(state);
      expect(panelEventSchema.parse(JSON.parse(JSON.stringify(wire)))).toEqual(wire);
    }
    for (const waking of ["yes", 1, null]) {
      expect(panelEventSchema.safeParse(message({ ...requesting, waking })).success).toBe(false);
    }
  });

  it("serializes reconnecting and failed lifecycle snapshots through protocol v1", () => {
    const reconnecting = {
      type: "session.snapshot",
      protocolVersion: 1,
      snapshot: { ...snapshot, state: { phase: "reconnecting", sessionId: "s1", tabId: 3 } },
    };
    const failed = {
      type: "session.snapshot",
      protocolVersion: 1,
      snapshot: {
        ...snapshot,
        state: {
          phase: "failed",
          sessionId: "s1",
          tabId: 3,
          reason: { kind: "error", failure: { code: "socket_failed", diagnostic: "closed" } },
        },
      },
    };
    expect(panelEventSchema.parse(reconnecting)).toEqual(reconnecting);
    expect(panelEventSchema.parse(failed)).toEqual(failed);
  });
});
