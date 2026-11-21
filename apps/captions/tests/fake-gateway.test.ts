import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_MAX_MESSAGE_BYTES, FAKE_PROTOCOL_VERSION, FakeGatewaySession, type SessionOutput } from "../fake-gateway/fake-session";
import { isAllowedOrigin, startFakeGateway } from "../fake-gateway/server";
import { PROTOCOL_VERSION } from "../src/protocol/common";
import {
  gatewayServerMessageSchema,
  MAX_GATEWAY_MESSAGE_BYTES,
  type GatewayServerMessage,
} from "../src/protocol/gateway-messages";

let server: Server | null = null;

afterEach(async () => {
  const current = server;
  server = null;
  if (current !== null) {
    current.closeAllConnections();
    await new Promise<void>((resolve) => current.close(() => resolve()));
  }
});

const configure = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: "stream.configure",
    protocolVersion: 1,
    sessionId: "s1",
    encoding: "pcm_s16le",
    sampleRateHz: 16_000,
    channels: 1,
    language: "en",
    ...overrides,
  });
const frame = (seq: number, byteLength: number, overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: "audio.frame",
    protocolVersion: 1,
    sessionId: "s1",
    seq,
    byteLength,
    startSample: seq * (byteLength / 2),
    sampleCount: byteLength / 2,
    ...overrides,
  });

/** Every message the fake emits must satisfy the extension's schema. */
function messages(outputs: readonly SessionOutput[]): GatewayServerMessage[] {
  return outputs.flatMap((output) => {
    if (output.kind === "close") return [];
    const parsed = gatewayServerMessageSchema.safeParse(output.message);
    if (!parsed.success) throw parsed.error;
    return [parsed.data];
  });
}

function expectTerminal(outputs: readonly SessionOutput[], code: string): void {
  const [end] = messages(outputs);
  expect(end).toMatchObject({ type: "stream.end", reason: { code } });
  expect(outputs.at(-1)).toMatchObject({ kind: "close", code: 1008 });
}

function configured(): FakeGatewaySession {
  const session = new FakeGatewaySession();
  expect(messages(session.handleText(configure()))).toEqual([
    { type: "stream.ready", protocolVersion: 1, seq: 0, sessionId: "s1" },
  ]);
  return session;
}

describe("FakeGatewaySession (protocol v1)", () => {
  it("shares the extension's protocol constants", () => {
    expect(FAKE_PROTOCOL_VERSION).toBe(PROTOCOL_VERSION);
    expect(FAKE_MAX_MESSAGE_BYTES).toBe(MAX_GATEWAY_MESSAGE_BYTES);
  });

  it("rejects malformed, unsupported-version and invalid configuration with a typed stream.end", () => {
    expectTerminal(new FakeGatewaySession().handleText("{nope"), "malformed_message");
    expectTerminal(new FakeGatewaySession().handleText(configure({ protocolVersion: 2 })), "unsupported_version");
    expectTerminal(new FakeGatewaySession().handleText(configure({ protocolVersion: undefined })), "malformed_message");
    expectTerminal(new FakeGatewaySession().handleText(configure({ language: "fr" })), "invalid_configuration");
    expectTerminal(new FakeGatewaySession().handleText(configure({ encoding: "audio/webm" })), "invalid_configuration");
    expectTerminal(new FakeGatewaySession().handleText(configure({ channels: 2 })), "invalid_configuration");
    expectTerminal(new FakeGatewaySession().handleBinary(10), "not_configured");
    const end = messages(new FakeGatewaySession().handleText(configure({ protocolVersion: 2 })))[0];
    expect(end).toMatchObject({ sessionId: null, seq: 0 });
  });

  it("rejects reconfiguration, stale sessions and audio without a matching header", () => {
    expectTerminal(configured().handleText(configure()), "invalid_configuration");
    expectTerminal(configured().handleText(frame(0, 4, { sessionId: "old" })), "stale_session");
    expectTerminal(configured().handleBinary(4), "bad_sequence");
    const mismatch = configured();
    expect(mismatch.handleText(frame(0, 4))).toEqual([]);
    expectTerminal(mismatch.handleBinary(5), "bad_sequence");
    const doubleHeader = configured();
    doubleHeader.handleText(frame(0, 4));
    expectTerminal(doubleHeader.handleText(frame(1, 4)), "bad_sequence");
  });

  it("rejects duplicate and out-of-order audio seq without counting the frame", () => {
    for (const badSeq of [1, 0]) {
      const session = configured();
      session.handleText(frame(0, 4));
      session.handleBinary(4);
      session.handleText(frame(1, 4));
      session.handleBinary(4);
      expectTerminal(session.handleText(frame(badSeq, 4)), "bad_sequence");
      expect(session.audioFrames).toBe(2);
      expect(session.handleBinary(4)).toEqual([]); // closed: nothing more happens
      expect(session.audioFrames).toBe(2);
    }
  });

  it("accepts capture-time gaps but rejects overlapping capture timing", () => {
    const acceptedGap = configured();
    acceptedGap.handleText(frame(0, 4));
    acceptedGap.handleBinary(4);
    expect(acceptedGap.handleText(frame(2, 4, { startSample: 10 }))).toEqual([]);
    expect(acceptedGap.handleBinary(4).some((output) => output.kind === "close")).toBe(false);

    const overlap = configured();
    overlap.handleText(frame(0, 4));
    overlap.handleBinary(4);
    expectTerminal(overlap.handleText(frame(1, 4, { startSample: 1 })), "bad_sequence");
  });

  it("plays the fixed script once with increasing seq after the first complete frame", () => {
    const session = configured();
    session.handleText(frame(0, 4));
    const script = messages(session.handleBinary(4));
    expect(script.map((m) => (m.type === "transcript" ? `${m.event.type}:${m.event.segmentId}:${m.seq}` : m.type))).toEqual([
      "interim:seg-1:1",
      "interim:seg-1:2",
      "final:seg-1:3",
      "interim:seg-2:4",
      "final:seg-2:5",
    ]);
    session.handleText(frame(1, 4));
    expect(session.handleBinary(4)).toEqual([]);
  });

  it("only allows extension origins or non-browser clients", () => {
    expect(isAllowedOrigin("chrome-extension://abc")).toBe(true);
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin("https://example.com")).toBe(false);
  });
});

async function connect(): Promise<WebSocket> {
  server = await startFakeGateway({ port: 0, log: () => undefined });
  const { port } = server.address() as AddressInfo;
  return new WebSocket(`ws://127.0.0.1:${port}/stream`);
}

describe("fake gateway over a real WebSocket (C-4)", () => {
  it("emits interim then final events, validated by the extension schema", async () => {
    const socket = await connect();
    const received: GatewayServerMessage[] = [];
    const done = new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => socket.send(configure()));
      socket.addEventListener("message", (event: MessageEvent<unknown>) => {
        const parsed = gatewayServerMessageSchema.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) {
          reject(parsed.error);
          return;
        }
        received.push(parsed.data);
        if (parsed.data.type === "stream.ready") {
          socket.send(frame(0, 2048));
          socket.send(new Uint8Array(2048));
        }
        if (parsed.data.type === "stream.end") reject(new Error(`unexpected stream.end ${parsed.data.reason.code}`));
        if (parsed.data.type === "transcript" && parsed.data.event.segmentId === "seg-2" && parsed.data.event.type === "final") {
          resolve();
        }
      });
      socket.addEventListener("error", () => reject(new Error("socket error")));
    });
    await done;
    socket.close();
    const kinds = received.map((m) => (m.type === "transcript" ? `${m.event.type}:${m.event.segmentId}` : m.type));
    expect(kinds).toEqual([
      "stream.ready",
      "interim:seg-1",
      "interim:seg-1",
      "final:seg-1",
      "interim:seg-2",
      "final:seg-2",
    ]);
    expect(received.map((m) => m.seq)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(received.every((m) => m.sessionId === "s1")).toBe(true);
  }, 10_000);

  it("sends a typed stream.end and closes on an unsupported protocol version", async () => {
    const socket = await connect();
    const outcome = await new Promise<{ message: GatewayServerMessage; code: number }>((resolve, reject) => {
      let message: GatewayServerMessage | null = null;
      socket.addEventListener("open", () => socket.send(configure({ protocolVersion: 99 })));
      socket.addEventListener("message", (event: MessageEvent<unknown>) => {
        const parsed = gatewayServerMessageSchema.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) reject(parsed.error);
        else message = parsed.data;
      });
      socket.addEventListener("close", (event: CloseEvent) => {
        if (message === null) reject(new Error("closed without stream.end"));
        else resolve({ message, code: event.code });
      });
    });
    expect(outcome.message).toMatchObject({ type: "stream.end", sessionId: null, reason: { code: "unsupported_version" } });
    expect(outcome.code).toBe(1008);
  }, 10_000);
});
