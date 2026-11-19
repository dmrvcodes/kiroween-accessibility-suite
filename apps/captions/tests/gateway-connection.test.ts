import { afterEach, describe, expect, it, vi } from "vitest";
import { openGatewayConnection, type SocketHandlers, type SocketLike } from "../src/offscreen/gateway-connection";
import type { TranscriptEvent } from "../src/transcript/live-transcript";

class FakeSocket implements SocketLike {
  readonly sent: (string | Blob)[] = [];
  closeCalls = 0;
  handlers: SocketHandlers | null = null;
  send(data: string | Blob): void {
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
    encoding: "audio/webm",
    timeoutMs: overrides.timeoutMs ?? 1000,
    signal: overrides.signal ?? new AbortController().signal,
    createSocket: () => socket,
    onTranscript: (event) => transcripts.push(event),
    onClosed: (error) => closed.push(error.code),
  });
  return { socket, transcripts, closed, promise };
}

const event = (sessionId: string): TranscriptEvent => ({
  type: "interim",
  sessionId,
  segmentId: "a",
  revision: 0,
  text: "hi",
  range: { startSeconds: 0, endSeconds: 1 },
});

afterEach(() => {
  vi.useRealTimers();
});

describe("openGatewayConnection (C-4)", () => {
  it("negotiates, resolves on ready, forwards validated transcript events for its session only", async () => {
    const c = open();
    c.socket.h.open();
    expect(JSON.parse(String(c.socket.sent[0]))).toEqual({
      type: "stream.configure",
      protocolVersion: 1,
      sessionId: "s1",
      encoding: "audio/webm",
      language: "en",
    });
    c.socket.h.message(JSON.stringify({ type: "stream.ready", sessionId: "s1" }));
    const connection = await c.promise;

    c.socket.h.message(JSON.stringify({ type: "transcript", event: event("s1") }));
    c.socket.h.message(JSON.stringify({ type: "transcript", event: event("other") }));
    expect(c.transcripts).toEqual([event("s1")]);

    connection.close();
    connection.close();
    expect(c.socket.closeCalls).toBe(1);
    c.socket.h.close();
    expect(c.closed).toEqual([]); // a deliberate close is not reported as a failure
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

  it("rejects and closes when Stop aborts before ready", async () => {
    const abort = new AbortController();
    const c = open({ signal: abort.signal });
    abort.abort();
    await expect(c.promise).rejects.toMatchObject({ code: "startup_failed" });
    expect(c.socket.closeCalls).toBe(1);
  });

  it("treats malformed gateway messages as a socket failure after ready", async () => {
    const c = open();
    c.socket.h.message(JSON.stringify({ type: "stream.ready", sessionId: "s1" }));
    await c.promise;
    c.socket.h.message("{not json");
    expect(c.closed).toEqual(["socket_failed"]);
    expect(c.socket.closeCalls).toBe(1);
  });
});
