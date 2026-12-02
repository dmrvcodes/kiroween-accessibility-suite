import { afterEach, describe, expect, it, vi } from "vitest";
import { GATEWAY_READY_TIMEOUT_MS } from "../src/config";
import { connectionLossOf, openGatewayConnection, type SocketHandlers, type SocketLike } from "../src/offscreen/gateway-connection";
import { gatewayClientMessageSchema, type TranscriptEvent } from "@accessibility/core/speech-protocol";
import type { Pcm16AudioFrame } from "../src/audio/audio-frame";

class FakeSocket implements SocketLike {
  readonly sent: (string | ArrayBuffer)[] = [];
  closeCalls = 0;
  handlers: SocketHandlers | null = null;
  send(data: string | ArrayBuffer): void {
    this.sent.push(data);
  }
  close(): void {
    this.closeCalls += 1;
  }
  listen(handlers: SocketHandlers): void {
    this.handlers = handlers;
  }
  get h(): SocketHandlers {
    if (this.handlers === null) throw new Error("not listening");
    return this.handlers;
  }
}

function open(overrides: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  const socket = new FakeSocket();
  const transcripts: TranscriptEvent[] = [];
  const closed: string[] = [];
  const promise = openGatewayConnection({
    url: "ws://127.0.0.1:1/stream",
    sessionId: "s1",
    credential: "stream-credential-test",
    format: { encoding: "pcm_s16le", sampleRateHz: 16_000, channels: 1 },
    timeoutMs: overrides.timeoutMs ?? 1000,
    signal: overrides.signal ?? new AbortController().signal,
    createSocket: () => socket,
    onTranscript: (event) => transcripts.push(event),
    onClosed: (error) => closed.push(error.code),
  });
  return { socket, transcripts, closed, promise };
}

const event = (sessionId: string, revision = 0): TranscriptEvent => ({
  type: "interim",
  sessionId,
  segmentId: "a",
  revision,
  text: "hi",
  range: { startSeconds: 0, endSeconds: 1 },
});

const ready = (seq = 0, sessionId = "s1"): string =>
  JSON.stringify({ type: "stream.ready", protocolVersion: 1, seq, sessionId });
const transcriptMessage = (seq: number, ev: TranscriptEvent = event("s1"), sessionId = ev.sessionId): string =>
  JSON.stringify({ type: "transcript", protocolVersion: 1, seq, sessionId, event: ev });

const audioFrame = (seq: number, sampleCount: number): Pcm16AudioFrame => ({
  type: "pcm16.frame",
  seq,
  startSample: seq * 160,
  sampleCount,
  sampleRateHz: 16_000,
  pcm: new ArrayBuffer(sampleCount * 2),
});

async function readyConnection() {
  const c = open();
  c.socket.h.open();
  c.socket.h.message(ready(0));
  const connection = await c.promise;
  return { ...c, connection };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("openGatewayConnection (C-4)", () => {
  it("negotiates v1, resolves on ready and forwards validated transcript events", async () => {
    const c = open();
    c.socket.h.open();
    expect(JSON.parse(String(c.socket.sent[0]))).toEqual({
      type: "stream.configure",
      protocolVersion: 1,
      sessionId: "s1",
      encoding: "pcm_s16le",
      sampleRateHz: 16_000,
      channels: 1,
      language: "en",
      credential: "stream-credential-test",
    });
    c.socket.h.message(ready(0));
    const connection = await c.promise;
    c.socket.h.message(transcriptMessage(1));
    c.socket.h.message(transcriptMessage(3, event("s1", 1))); // gaps are allowed
    expect(c.transcripts).toEqual([event("s1"), event("s1", 1)]);
    connection.close();
    connection.close();
    expect(c.socket.closeCalls).toBe(1);
    const sentText = c.socket.sent.filter((data): data is string => typeof data === "string").map((data) => JSON.parse(data));
    expect(sentText.filter((message) => message.type === "stream.end")).toEqual([
      { type: "stream.end", protocolVersion: 1, sessionId: "s1", reason: { code: "client_stop" } },
    ]);
    expect(gatewayClientMessageSchema.safeParse(sentText.at(-1)).success).toBe(true);
    c.socket.h.close();
    expect(c.closed).toEqual([]); // a deliberate close is not reported as a failure
  });

  it("sends each audio chunk as a sequenced audio.frame header followed by the binary chunk", async () => {
    const c = await readyConnection();
    const first = audioFrame(0, 160);
    const second = audioFrame(1, 240);
    c.connection.sendAudio(first);
    c.connection.sendAudio(second);
    const [, header0, chunk0, header1, chunk1] = c.socket.sent;
    for (const header of [header0, header1]) {
      expect(gatewayClientMessageSchema.safeParse(JSON.parse(String(header))).success).toBe(true);
    }
    expect(JSON.parse(String(header0))).toEqual({
      type: "audio.frame",
      protocolVersion: 1,
      sessionId: "s1",
      seq: 0,
      byteLength: 320,
      startSample: 0,
      sampleCount: 160,
    });
    expect(JSON.parse(String(header1))).toMatchObject({ seq: 1, byteLength: 480, startSample: 160, sampleCount: 240 });
    expect(chunk0).toBe(first.pcm);
    expect(chunk1).toBe(second.pcm);
  });

  it("rejects with socket_failed and closes when the connection fails before ready", async () => {
    const c = open();
    c.socket.h.error();
    await expect(c.promise).rejects.toMatchObject({ code: "socket_failed" });
    expect(c.socket.closeCalls).toBe(1);
  });

  it("rejects when the gateway does not become ready in time", async () => {
    vi.useFakeTimers();
    const c = open({ timeoutMs: 50 });
    vi.advanceTimersByTime(60);
    await expect(c.promise).rejects.toMatchObject({ code: "socket_failed" });
    expect(c.socket.closeCalls).toBe(1);
  });

  describe("stream-ready wait (C-5, design timer contract 10 s < 12 s < 18 s)", () => {
    // The gateway's opening deadline is `DEFAULT_LIMITS.openingTimeoutMs` in apps/speech-gateway.
    // Captions must not import another app, so it is a documented literal here.
    const GATEWAY_OPENING_DEADLINE_MS = 12_000;

    it("waits 18 s, longer than the gateway's opening deadline", () => {
      expect(GATEWAY_READY_TIMEOUT_MS).toBe(18_000);
      expect(GATEWAY_READY_TIMEOUT_MS).toBeGreaterThan(GATEWAY_OPENING_DEADLINE_MS);
    });

    it("is still waiting at 17.9 s and fails with ready_timeout at 18 s", async () => {
      vi.useFakeTimers();
      const c = open({ timeoutMs: GATEWAY_READY_TIMEOUT_MS });
      c.socket.h.open();
      let settled = false;
      const outcome = c.promise.then(
        () => "ready",
        (error: unknown) => error,
      );
      void outcome.then(() => {
        settled = true;
      });
      vi.advanceTimersByTime(17_900);
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(c.socket.closeCalls).toBe(0);

      vi.advanceTimersByTime(100);
      const error = await outcome;
      expect(error).toMatchObject({ code: "socket_failed" });
      expect(connectionLossOf(error)).toEqual({ kind: "ready_timeout" });
      expect(c.socket.closeCalls).toBe(1);
    });

    it("reports the gateway's typed provider_unavailable at its opening deadline instead of a local timeout", async () => {
      vi.useFakeTimers();
      const c = open({ timeoutMs: GATEWAY_READY_TIMEOUT_MS });
      c.socket.h.open();
      vi.advanceTimersByTime(GATEWAY_OPENING_DEADLINE_MS + 1_000); // configure round trip included
      c.socket.h.message(
        JSON.stringify({
          type: "stream.end",
          protocolVersion: 1,
          seq: 0,
          sessionId: "s1",
          reason: { code: "provider_unavailable", message: "The speech provider did not start in time." },
        }),
      );
      const error = await c.promise.catch((cause: unknown) => cause);
      expect(connectionLossOf(error)).toEqual({ kind: "gateway_end", code: "provider_unavailable" });
      vi.advanceTimersByTime(GATEWAY_READY_TIMEOUT_MS);
      expect(c.socket.closeCalls).toBe(1); // the ready timer was cleared with the failure
    });
  });

  it("rejects and closes when Stop aborts before ready", async () => {
    const abort = new AbortController();
    const c = open({ signal: abort.signal });
    abort.abort();
    await expect(c.promise).rejects.toMatchObject({ code: "startup_failed" });
    expect(c.socket.closeCalls).toBe(1);
  });
});

describe("openGatewayConnection rejection policy (protocol v1)", () => {
  it("fails the handshake with protocol_mismatch when the gateway answers with another version", async () => {
    const c = open();
    c.socket.h.open();
    c.socket.h.message(JSON.stringify({ type: "stream.ready", protocolVersion: 2, seq: 0, sessionId: "s1" }));
    await expect(c.promise).rejects.toMatchObject({ code: "protocol_mismatch" });
    expect(c.socket.closeCalls).toBe(1);
  });

  it("maps a typed stream.end before configuration to its failure code", async () => {
    const mismatch = open();
    mismatch.socket.h.message(
      JSON.stringify({
        type: "stream.end",
        protocolVersion: 1,
        seq: 0,
        sessionId: null,
        reason: { code: "unsupported_version", message: "Only protocol version 1 is supported." },
      }),
    );
    await expect(mismatch.promise).rejects.toMatchObject({ code: "protocol_mismatch" });

    const other = open();
    other.socket.h.message(
      JSON.stringify({
        type: "stream.end",
        protocolVersion: 1,
        seq: 0,
        sessionId: "s1",
        reason: { code: "invalid_configuration", message: "bad" },
      }),
    );
    await expect(other.promise).rejects.toMatchObject({ code: "socket_failed", message: expect.stringContaining("invalid_configuration") });
  });

  it("reports a typed stream.end after ready through onClosed", async () => {
    const c = await readyConnection();
    c.socket.h.message(
      JSON.stringify({ type: "stream.end", protocolVersion: 1, seq: 1, sessionId: "s1", reason: { code: "bad_sequence", message: "x" } }),
    );
    expect(c.closed).toEqual(["socket_failed"]);
    expect(c.socket.closeCalls).toBe(1);
  });

  it("attaches a typed loss to each failure so the reconnect policy can classify it (Task 10)", async () => {
    const afterReady = async (data: string | null) => {
      const losses: unknown[] = [];
      const socket = new FakeSocket();
      const promise = openGatewayConnection({
        url: "ws://127.0.0.1:1/stream",
        sessionId: "s1",
        credential: "stream-credential-test",
        format: { encoding: "pcm_s16le", sampleRateHz: 16_000, channels: 1 },
        timeoutMs: 1000,
        signal: new AbortController().signal,
        createSocket: () => socket,
        onTranscript: () => undefined,
        onClosed: (error) => losses.push(connectionLossOf(error)),
      });
      socket.h.open();
      socket.h.message(ready(0));
      await promise;
      if (data === null) socket.h.close();
      else socket.h.message(data);
      return losses;
    };
    expect(await afterReady(null)).toEqual([{ kind: "socket_closed" }]);
    expect(
      await afterReady(
        JSON.stringify({ type: "stream.end", protocolVersion: 1, seq: 1, sessionId: "s1", reason: { code: "provider_unavailable", message: "x" } }),
      ),
    ).toEqual([{ kind: "gateway_end", code: "provider_unavailable" }]);
    expect(await afterReady("{not json")).toEqual([{ kind: "protocol_violation" }]);

    const beforeReady = open();
    beforeReady.socket.h.open();
    beforeReady.socket.h.error();
    await expect(beforeReady.promise.catch((error: unknown) => connectionLossOf(error))).resolves.toEqual({ kind: "socket_error" });
  });
  const violations: readonly (readonly [string, unknown])[] = [
    ["malformed JSON", "{not json"],
    ["a binary frame", new ArrayBuffer(4)],
    ["a missing protocolVersion", JSON.stringify({ type: "transcript", seq: 1, sessionId: "s1", event: event("s1") })],
    ["an unknown type", JSON.stringify({ type: "stream.paused", protocolVersion: 1, seq: 1, sessionId: "s1" })],
    ["a missing seq", JSON.stringify({ type: "transcript", protocolVersion: 1, sessionId: "s1", event: event("s1") })],
    ["a stale session", transcriptMessage(1, event("old"))],
    ["an event for another session than its envelope", transcriptMessage(1, event("old"), "s1")],
    ["a duplicate seq", transcriptMessage(0)],
    ["a second stream.ready", ready(1)],
  ];

  for (const [name, data] of violations) {
    it(`does not apply ${name} after ready and fails the connection with socket_failed`, async () => {
      const c = await readyConnection();
      c.socket.h.message(data);
      expect(c.transcripts).toEqual([]);
      expect(c.closed).toEqual(["socket_failed"]);
      expect(c.socket.closeCalls).toBe(1);
      c.socket.h.message(transcriptMessage(5)); // nothing is applied once closed
      expect(c.transcripts).toEqual([]);
      expect(c.closed).toHaveLength(1);
    });
  }

  it("does not apply an out-of-order transcript", async () => {
    const c = await readyConnection();
    c.socket.h.message(transcriptMessage(3));
    c.socket.h.message(transcriptMessage(2, event("s1", 1)));
    expect(c.transcripts).toEqual([event("s1")]);
    expect(c.closed).toEqual(["socket_failed"]);
  });

  it("fails closed with protocol_mismatch when a version change arrives mid-session", async () => {
    const c = await readyConnection();
    c.socket.h.message(JSON.stringify({ type: "transcript", protocolVersion: 2, seq: 1, sessionId: "s1", event: event("s1") }));
    expect(c.transcripts).toEqual([]);
    expect(c.closed).toEqual(["protocol_mismatch"]);
  });

  it("rejects a transcript sent before stream.ready", async () => {
    const c = open();
    c.socket.h.message(transcriptMessage(0));
    await expect(c.promise).rejects.toMatchObject({ code: "socket_failed" });
    expect(c.transcripts).toEqual([]);
  });
});
