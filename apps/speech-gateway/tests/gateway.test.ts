import { credentialExchangeResponseSchema } from "@accessibility/core/speech-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { hashAccessCode } from "../src/auth/access-code-hash";
import { grantIdFor } from "../src/auth/grant-store";
import { createFakeSpeechProvider, FAKE_PHRASES } from "../src/providers/fake-provider";
import { ProviderUnavailableError, type SpeechProvider, type SpeechProviderSession } from "../src/providers/speech-provider";
import {
  connect,
  EXTENSION_ID,
  FRAME_SAMPLES,
  RATE,
  SESSION_ID,
  startGateway,
  until,
  type Harness,
  type HarnessOptions,
} from "./helpers";

let harness: Harness | null = null;

async function gateway(options: HarnessOptions = {}): Promise<Harness> {
  harness = await startGateway(options);
  return harness;
}

afterEach(async () => {
  await harness?.close();
  harness = null;
});

function fakeStats(h: Harness) {
  const provider = h.provider as ReturnType<typeof createFakeSpeechProvider>;
  return provider.sessions;
}

describe("GET /health (C-12)", () => {
  it("reports liveness without secrets or session details", async () => {
    const h = await gateway();
    const response = await h.app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", service: "speech-gateway", protocolVersion: 1, provider: "fake" });
  });
});

describe("stream happy path (C-3, C-4)", () => {
  it("acknowledges configuration, streams fake interim and final results, and cleans up on client stream.end", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    await client.ready();
    expect(client.received[0]).toEqual({ type: "stream.ready", protocolVersion: 1, seq: 0, sessionId: SESSION_ID });

    // 2.2 s of audio: the fake provider finalizes seg-1 at 2 s of received audio.
    client.frames(Math.ceil((2.2 * RATE) / FRAME_SAMPLES));
    const final = await client.waitFor((m) => m.type === "transcript" && m.event.type === "final");
    const transcripts = client.received.flatMap((m) => (m.type === "transcript" ? [m.event] : []));
    const interims = transcripts.filter((event) => event.type === "interim");
    expect(interims.length).toBeGreaterThanOrEqual(3);
    expect(interims.every((event) => event.segmentId === "seg-1")).toBe(true);
    expect(interims.map((event) => event.revision)).toEqual(interims.map((_, index) => index));
    expect(final).toMatchObject({
      sessionId: SESSION_ID,
      event: {
        type: "final",
        sessionId: SESSION_ID,
        segmentId: "seg-1",
        revision: interims.length,
        text: FAKE_PHRASES[0],
        range: { startSeconds: 0, endSeconds: 2 },
      },
    });
    const seqs = client.received.map((m) => m.seq);
    expect(seqs).toEqual(seqs.map((_, index) => index));
    expect(client.invalid).toEqual([]);

    client.sendJson({ type: "stream.end", protocolVersion: 1, sessionId: SESSION_ID, reason: { code: "client_stop" } });
    expect(await client.closed).toEqual({ code: 1000, reason: "client stop" });
    expect(await h.sessions[0]?.ended).toEqual({ kind: "client_stop" });
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
    expect(h.scheduler.pending).toBe(0);
  });

  it("maps provider time back to capture time across a client-side audio gap", async () => {
    const h = await gateway({ fake: { segmentSeconds: 1, interimEverySeconds: 10 } });
    const client = await connect(h.url);
    await client.ready();
    const half = RATE / 2 / FRAME_SAMPLES; // 0.5 s of frames
    client.frames(half, 0, 0);
    // The client dropped 3 s of audio (seq and capture time jump forward).
    client.frames(half, 1_000, 3.5 * RATE);
    const final = await client.waitFor((m) => m.type === "transcript" && m.event.type === "final");
    expect(final.type === "transcript" && final.event.range).toEqual({ startSeconds: 0, endSeconds: 4 });
  });
});

describe("negotiation (C-3)", () => {
  const cases: readonly (readonly [string, Record<string, unknown>, string])[] = [
    ["an unsupported protocol version", { protocolVersion: 2 }, "unsupported_version"],
    ["an unsupported encoding", { encoding: "opus" }, "unsupported_encoding"],
    ["stereo audio", { channels: 2 }, "unsupported_encoding"],
    ["a sample rate above the supported range", { sampleRateHz: 192_000 }, "unsupported_sample_rate"],
    ["a sample rate below the supported range", { sampleRateHz: 4_000 }, "unsupported_sample_rate"],
    ["a fractional sample rate", { sampleRateHz: 44_100.5 }, "unsupported_sample_rate"],
    ["an unsupported language", { language: "fr" }, "invalid_configuration"],
  ];
  for (const [name, overrides, code] of cases) {
    it(`rejects ${name} with a typed stream.end (${code}) and closes`, async () => {
      const h = await gateway();
      const client = await connect(h.url);
      client.configure(overrides);
      const end = await client.end();
      expect(end.reason.code).toBe(code);
      expect((await client.closed).code).toBe(1008);
      expect(fakeStats(h)).toHaveLength(0);
    });
  }

  it("rejects audio before stream.configure and a second configure", async () => {
    const h = await gateway();
    const early = await connect(h.url);
    early.frame(0, 0);
    expect((await early.end()).reason.code).toBe("not_configured");

    const twice = await connect(h.url);
    await twice.ready();
    twice.configure();
    expect((await twice.end()).reason.code).toBe("invalid_configuration");
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
  });

  it("ends a stream that never configures within the deadline", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    await until(() => h.sessions.length === 1);
    h.scheduler.advance(5_000);
    expect((await client.end()).reason.code).toBe("not_configured");
  });
});

describe("origin allowlist (C-3, C-12)", () => {
  it.each([
    ["a web origin", "https://lesson.example"],
    ["a malformed extension origin", "chrome-extension://not-an-id"],
    ["no origin", null],
  ])("rejects %s before reading any message", async (_name, origin) => {
    const h = await gateway();
    const client = await connect(h.url, origin);
    const end = await client.end();
    expect(end).toMatchObject({ seq: 0, sessionId: null, reason: { code: "origin_not_allowed" } });
    expect((await client.closed).code).toBe(1008);
  });

  it("accepts only configured extension IDs when they are set", async () => {
    const h = await gateway({ allowedExtensionIds: [EXTENSION_ID] });
    const other = await connect(h.url, `chrome-extension://${"p".repeat(32)}`);
    expect((await other.end()).reason.code).toBe("origin_not_allowed");
    const allowed = await connect(h.url);
    await allowed.ready();
  });
});

describe("frame validation (C-5, C-12)", () => {
  it("rejects a header announcing a frame above the configured limit", async () => {
    const h = await gateway({ limits: { maxFrameBytes: 1024 } });
    const client = await connect(h.url);
    await client.ready();
    client.header(0, 0, 600);
    expect((await client.end()).reason.code).toBe("frame_too_large");
    expect((await client.closed).code).toBe(1009);
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
  });

  it("rejects an oversized binary payload", async () => {
    const h = await gateway({ limits: { maxFrameBytes: 1024 } });
    const client = await connect(h.url);
    await client.ready();
    client.header(0, 0, 100);
    client.socket.send(new Uint8Array(2048));
    expect((await client.end()).reason.code).toBe("frame_too_large");
  });

  it("rejects an oversized text message", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    client.socket.send("x".repeat(5_000));
    expect((await client.end()).reason.code).toBe("frame_too_large");
  });

  it("rejects a payload whose size does not match its header", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    await client.ready();
    client.header(0, 0, 100);
    client.socket.send(new Uint8Array(198));
    expect((await client.end()).reason.code).toBe("bad_sequence");
  });

  it("rejects binary audio without a header and a header without its audio", async () => {
    const h = await gateway();
    const orphan = await connect(h.url);
    await orphan.ready();
    orphan.socket.send(new Uint8Array(4));
    expect((await orphan.end()).reason.code).toBe("bad_sequence");

    const missing = await connect(h.url);
    await missing.ready();
    missing.header(0, 0);
    missing.header(1, FRAME_SAMPLES);
    expect((await missing.end()).reason.code).toBe("bad_sequence");
  });

  it.each([
    ["a duplicate seq", 1, 2 * FRAME_SAMPLES],
    ["a decreasing seq", 0, 2 * FRAME_SAMPLES],
    ["overlapping capture timing", 5, FRAME_SAMPLES / 2],
  ])("rejects %s", async (_name, seq, startSample) => {
    const h = await gateway();
    const client = await connect(h.url);
    await client.ready();
    client.frame(0, 0);
    client.frame(1, FRAME_SAMPLES);
    client.header(seq, startSample);
    expect((await client.end()).reason.code).toBe("bad_sequence");
    expect(fakeStats(h)[0]?.framesWritten).toBe(2);
  });

  it("accepts sequence and timing gaps after client-side loss", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    await client.ready();
    client.frame(0, 0);
    client.frame(7, 10 * FRAME_SAMPLES);
    client.sendJson({ type: "stream.end", protocolVersion: 1, sessionId: SESSION_ID, reason: { code: "client_stop" } });
    expect((await client.closed).code).toBe(1000);
    expect(fakeStats(h)[0]?.framesWritten).toBe(2);
  });

  it("rejects malformed JSON and messages for another session", async () => {
    const h = await gateway();
    const malformed = await connect(h.url);
    malformed.socket.send("{nope");
    expect((await malformed.end()).reason.code).toBe("malformed_message");

    const stale = await connect(h.url);
    await stale.ready();
    stale.header(0, 0, FRAME_SAMPLES, { sessionId: "other" });
    expect((await stale.end()).reason.code).toBe("stale_session");
  });
});

describe("session limits (C-12)", () => {
  it("ends a stream at the maximum wall-clock duration and closes the provider once", async () => {
    const h = await gateway({ limits: { maxSessionMs: 60_000, idleTimeoutMs: 120_000 } });
    const client = await connect(h.url);
    await client.ready();
    h.scheduler.advance(59_999);
    expect(h.sessions[0]?.phase).toBe("ready");
    h.scheduler.advance(1);
    expect((await client.end()).reason.code).toBe("session_duration_exceeded");
    expect((await client.closed).code).toBe(1008);
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
    expect(h.scheduler.pending).toBe(0);
  });

  it("ends a stream whose received audio exceeds the maximum duration", async () => {
    const h = await gateway({ limits: { maxSessionMs: 100 } });
    const client = await connect(h.url);
    await client.ready();
    client.frames(6); // 120 ms
    expect((await client.end()).reason.code).toBe("session_duration_exceeded");
    expect(fakeStats(h)[0]?.framesWritten).toBe(5);
  });

  it("ends an idle stream, and activity postpones the idle deadline", async () => {
    const h = await gateway({ limits: { idleTimeoutMs: 1_000 } });
    const client = await connect(h.url);
    await client.ready();
    h.scheduler.advance(900);
    client.frame(0, 0);
    await until(() => fakeStats(h)[0]?.framesWritten === 1);
    h.scheduler.advance(500);
    expect(h.sessions[0]?.phase).toBe("ready");
    h.scheduler.advance(1_000);
    expect((await client.end()).reason.code).toBe("idle_timeout");
  });

  it("rejects a stream when every process slot is taken and frees the slot after close", async () => {
    const h = await gateway({ limits: { maxConcurrentStreams: 1 } });
    const first = await connect(h.url);
    await first.ready();
    const second = await connect(h.url);
    second.configure({ sessionId: "session-2" });
    const end = await second.end();
    expect(end).toMatchObject({ sessionId: "session-2", reason: { code: "server_busy" } });
    expect((await second.closed).code).toBe(1013);

    first.socket.close();
    await h.sessions[0]?.ended;
    const third = await connect(h.url);
    await third.ready();
  });
});

describe("cleanup (C-2, C-12)", () => {
  it("closes the provider exactly once and releases the slot when the client disconnects", async () => {
    const h = await gateway({ limits: { maxConcurrentStreams: 1 } });
    const client = await connect(h.url);
    await client.ready();
    client.frames(10);
    client.socket.terminate();
    expect(await h.sessions[0]?.ended).toEqual({ kind: "disconnected" });
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
    expect(h.scheduler.pending).toBe(0);
    const next = await connect(h.url);
    await next.ready();
  });

  it("closes a provider that finishes opening after the client already left", async () => {
    let finishOpen: (session: SpeechProviderSession) => void = () => {};
    let closeCalls = 0;
    const provider: SpeechProvider = {
      name: "slow",
      supports: () => ({ ok: true }),
      open: () => new Promise((resolve) => (finishOpen = resolve)),
    };
    const h = await gateway({ provider });
    const client = await connect(h.url);
    client.configure();
    await until(() => h.sessions[0]?.phase === "opening");
    client.socket.terminate();
    await h.sessions[0]?.ended;
    finishOpen({ write() {}, close: async () => void (closeCalls += 1) });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(closeCalls).toBe(1);
    expect(client.received).toEqual([]);
  });

  it("sends server_shutdown to live streams when the gateway closes", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    await client.ready();
    const closing = h.app.close();
    expect((await client.end()).reason.code).toBe("server_shutdown");
    expect((await client.closed).code).toBe(1001);
    await closing;
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
    harness = null;
  });
});

/** A provider whose `open` settles only when the test says so. */
function slowProvider() {
  const opens: { resolve: (session: SpeechProviderSession) => void; reject: (cause: unknown) => void }[] = [];
  const provider: SpeechProvider = {
    name: "slow",
    supports: () => ({ ok: true }),
    open: () => new Promise((resolve, reject) => opens.push({ resolve, reject })),
  };
  let closeCalls = 0;
  const session: SpeechProviderSession = { write() {}, close: async () => void (closeCalls += 1) };
  return { provider, opens, session, closeCalls: () => closeCalls };
}

describe("provider opening deadline (C-5, C-12)", () => {
  const CODE = "opening-deadline-code";
  const SECRET = "test-credential-secret-0123456789abcdef";

  /** Grants mode with one process slot, so lease and slot release are both observable. */
  async function grantsGateway(provider: SpeechProvider) {
    const hash = await hashAccessCode(CODE, { log2N: 4, r: 1, p: 1 });
    const h = await gateway({
      provider,
      limits: { maxConcurrentStreams: 1 },
      access: { accessCodeHashes: [hash], credentialSecret: SECRET },
    });
    const response = await h.app.inject({
      method: "POST",
      url: "/v1/session-credentials",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ accessCode: CODE }),
    });
    const { credential } = credentialExchangeResponseSchema.parse(response.json());
    const activeStreams = () => h.access?.grants?.usage(grantIdFor(hash))?.activeStreams;
    return { h, credential, activeStreams };
  }

  it("keeps a stream whose provider opens at 11.9 s and sends stream.ready", async () => {
    const slow = slowProvider();
    const h = await gateway({ provider: slow.provider });
    const client = await connect(h.url);
    client.configure();
    await until(() => slow.opens.length === 1);
    h.scheduler.advance(11_900);
    expect(h.sessions[0]?.phase).toBe("opening");
    slow.opens[0]?.resolve(slow.session);
    const first = await client.waitFor((m) => m.type === "stream.ready" || m.type === "stream.end");
    expect(first).toEqual({ type: "stream.ready", protocolVersion: 1, seq: 0, sessionId: SESSION_ID });
  });

  it("ends a stream whose provider has not opened by 12 s and releases the grant lease and process slot", async () => {
    const slow = slowProvider();
    const { h, credential, activeStreams } = await grantsGateway(slow.provider);
    const client = await connect(h.url);
    client.configure({ credential });
    await until(() => slow.opens.length === 1);
    expect(activeStreams()).toBe(1);
    h.scheduler.advance(11_999);
    expect(h.sessions[0]?.phase).toBe("opening");
    h.scheduler.advance(1);
    expect(await client.end()).toMatchObject({
      seq: 0,
      sessionId: SESSION_ID,
      reason: { code: "provider_unavailable", message: "The speech provider did not start in time." },
    });
    expect((await client.closed).code).toBe(1011);
    expect(activeStreams()).toBe(0);
    expect(h.scheduler.pending).toBe(0);

    // The single process slot and the grant's single stream are free again.
    const next = await connect(h.url);
    next.configure({ sessionId: "session-2", credential });
    await until(() => slow.opens.length === 2);
    slow.opens[1]?.resolve(slow.session);
    await next.waitFor((m) => m.type === "stream.ready");
    expect(activeStreams()).toBe(1);
  });

  it("closes a provider that finishes opening after the deadline exactly once", async () => {
    const slow = slowProvider();
    const h = await gateway({ provider: slow.provider });
    const client = await connect(h.url);
    client.configure();
    await until(() => slow.opens.length === 1);
    h.scheduler.advance(12_000);
    expect((await client.end()).reason.code).toBe("provider_unavailable");
    await h.sessions[0]?.ended;
    slow.opens[0]?.resolve(slow.session);
    await until(() => slow.closeCalls() > 0);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(slow.closeCalls()).toBe(1);
    expect(client.received.map((m) => m.type)).toEqual(["stream.end"]);
    expect(h.scheduler.pending).toBe(0);
  });

  it.each([
    ["the client disconnects", "disconnected"],
    ["the gateway shuts down", "server_shutdown"],
    ["the provider fails to open", "provider_unavailable"],
  ] as const)("cancels the opening deadline when %s during opening", async (_name, expected) => {
    const slow = slowProvider();
    const h = await gateway({ provider: slow.provider });
    const client = await connect(h.url);
    client.configure();
    await until(() => slow.opens.length === 1);
    let closing: Promise<void> | null = null;
    if (expected === "disconnected") client.socket.terminate();
    else if (expected === "server_shutdown") {
      closing = h.app.close();
      harness = null;
    } else slow.opens[0]?.reject(new ProviderUnavailableError("network_error", "unreachable"));
    const end = await h.sessions[0]?.ended;
    // Shutdown's own socket-grace timer is cancelled once the socket has closed.
    await closing;
    expect(end?.kind === "gateway" ? end.reason.code : end?.kind).toBe(expected);
    expect(h.scheduler.pending).toBe(0);
  });
});

describe("provider failures (C-5)", () => {
  it("maps a mid-stream provider error to provider_error", async () => {
    const h = await gateway({ fake: { failAfterSeconds: 0.1 } });
    const client = await connect(h.url);
    await client.ready();
    client.frames(10);
    expect((await client.end()).reason).toEqual({ code: "provider_error", message: "The speech provider failed." });
    expect((await client.closed).code).toBe(1011);
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
  });

  it("maps an unreachable provider to provider_unavailable without sending stream.ready", async () => {
    const h = await gateway({ fake: { unavailable: true } });
    const client = await connect(h.url);
    client.configure();
    const end = await client.end();
    expect(end).toMatchObject({ seq: 0, sessionId: SESSION_ID, reason: { code: "provider_unavailable" } });
    expect(client.received.map((m) => m.type)).toEqual(["stream.end"]);
  });

  it("maps a provider that ends the stream on its own to provider_unavailable", async () => {
    const h = await gateway({ fake: { closeAfterSeconds: 0.1 } });
    const client = await connect(h.url);
    await client.ready();
    client.frames(10);
    expect((await client.end()).reason.code).toBe("provider_unavailable");
    expect(fakeStats(h)[0]?.closeCalls).toBe(1);
  });
});

describe("privacy of logs (C-12)", () => {
  it("logs counts and codes, never transcript text, audio or session IDs", async () => {
    const h = await gateway();
    const client = await connect(h.url);
    await client.ready();
    client.frames(Math.ceil((2.2 * RATE) / FRAME_SAMPLES));
    await client.waitFor((m) => m.type === "transcript" && m.event.type === "final");
    client.sendJson({ type: "stream.end", protocolVersion: 1, sessionId: SESSION_ID, reason: { code: "client_stop" } });
    await h.sessions[0]?.ended;
    const logs = h.logs.join("\n");
    expect(logs).toContain('"msg":"stream ended"');
    expect(logs).toContain('"frames":110');
    expect(logs).not.toContain(SESSION_ID);
    expect(logs).not.toContain("incoming request");
    for (const word of ["Welcome", "today's", "lesson"]) expect(logs).not.toContain(word);
  });
});
