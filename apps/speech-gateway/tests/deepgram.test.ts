import { inspect } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config";
import { createSpeechProvider } from "../src/providers/create-provider";
import {
  createDeepgramProvider,
  deepgramFormatSupport,
  reasonForUpgradeStatus,
  type DeepgramProviderOptions,
} from "../src/providers/deepgram/deepgram-provider";
import {
  ProviderUnavailableError,
  type SpeechProviderEvent,
  type SpeechProviderSession,
  type SpeechProviderStreamConfig,
} from "../src/providers/speech-provider";
import { Secret } from "../src/secret";
import { createTranscriptNormalizer } from "../src/sessions/transcript-normalizer";
import {
  CONFIGURE_SUCCESS,
  ERROR_MESSAGE,
  FAKE_DEEPGRAM_KEY,
  FakeProviderTransport,
  METADATA,
  PROVIDER_ERROR_DESCRIPTION,
  results,
  SPEECH_STARTED,
  UTTERANCE_END,
  type FakeProviderSocket,
} from "./deepgram-fixtures";
import { connect, EXTENSION_ID, FakeScheduler, FRAME_SAMPLES, RATE, SESSION_ID, startGateway, until, type Harness } from "./helpers";

const CONFIG: SpeechProviderStreamConfig = { encoding: "pcm_s16le", sampleRateHz: 16_000, channels: 1, language: "en" };

/** Lets queued microtasks (event delivery) run. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Opened {
  readonly session: SpeechProviderSession;
  readonly socket: FakeProviderSocket;
  readonly events: SpeechProviderEvent[];
  readonly scheduler: FakeScheduler;
}

function provider(overrides: Partial<DeepgramProviderOptions> = {}) {
  const scheduler = new FakeScheduler();
  const transport = new FakeProviderTransport();
  const instance = createDeepgramProvider({
    apiKey: new Secret(FAKE_DEEPGRAM_KEY),
    scheduler,
    socketFactory: transport.factory,
    ...overrides,
  });
  return { instance, scheduler, transport };
}

async function open(overrides: Partial<DeepgramProviderOptions> = {}): Promise<Opened> {
  const { instance, scheduler, transport } = provider(overrides);
  const events: SpeechProviderEvent[] = [];
  const pending = instance.open(CONFIG, (event) => events.push(event));
  const socket = transport.sockets[0];
  if (socket === undefined) throw new Error("no upstream socket");
  socket.events.open();
  return { session: await pending, socket, events, scheduler };
}

describe("Deepgram format negotiation (C-3)", () => {
  it("accepts pcm_s16le mono at 8–48 kHz and refuses other formats before connecting", async () => {
    expect(deepgramFormatSupport(CONFIG)).toEqual({ ok: true });
    expect(deepgramFormatSupport({ ...CONFIG, sampleRateHz: 48_000 })).toEqual({ ok: true });
    expect(deepgramFormatSupport({ ...CONFIG, sampleRateHz: 96_000 })).toMatchObject({ ok: false, code: "unsupported_sample_rate" });
    expect(deepgramFormatSupport({ ...CONFIG, sampleRateHz: 7_999 })).toMatchObject({ ok: false, code: "unsupported_sample_rate" });
    const stereo = { ...CONFIG, channels: 2 } as unknown as SpeechProviderStreamConfig;
    expect(deepgramFormatSupport(stereo)).toMatchObject({ ok: false, code: "unsupported_encoding" });
    const opus = { ...CONFIG, encoding: "opus" } as unknown as SpeechProviderStreamConfig;
    expect(deepgramFormatSupport(opus)).toMatchObject({ ok: false, code: "unsupported_encoding" });

    const { instance, transport } = provider();
    await expect(instance.open({ ...CONFIG, sampleRateHz: 96_000 }, () => {})).rejects.toBeInstanceOf(ProviderUnavailableError);
    expect(transport.sockets).toEqual([]);
  });

  it("requests linear16 at the negotiated rate with the key only in the Authorization header", async () => {
    const { socket } = await open({ model: "nova-3" });
    const url = new URL(socket.request.url);
    expect(`${url.origin}${url.pathname}`).toBe("wss://api.deepgram.com/v1/listen");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      model: "nova-3",
      language: "en",
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      punctuate: "true",
      smart_format: "true",
    });
    expect(socket.request.headers).toEqual({ Authorization: `Token ${FAKE_DEEPGRAM_KEY}` });
    expect(socket.request.url).not.toContain(FAKE_DEEPGRAM_KEY);
  });
});

describe("Deepgram audio and keep-alive (C-5)", () => {
  it("forwards a copy of each PCM frame as a binary message", async () => {
    const { session, socket } = await open();
    const pcm = new Uint8Array([1, 2, 3, 4]);
    session.write({ pcm, sampleCount: 2 });
    pcm[0] = 9;
    expect(socket.binaries).toEqual([new Uint8Array([1, 2, 3, 4])]);
  });

  it("sends KeepAlive only after a silent interval", async () => {
    const { session, socket, scheduler } = await open({ keepAliveMs: 3_000 });
    scheduler.advance(2_000);
    session.write({ pcm: new Uint8Array(4), sampleCount: 2 });
    scheduler.advance(1_000);
    expect(socket.texts).toEqual([]);
    scheduler.advance(3_000);
    expect(socket.texts).toEqual([JSON.stringify({ type: "KeepAlive" })]);
    scheduler.advance(3_000);
    expect(socket.texts).toHaveLength(2);
  });

  it("fails instead of queueing unbounded audio when the upstream socket is backed up", async () => {
    const { session, socket, events } = await open({ maxBufferedBytes: 8 });
    socket.bufferedAmount = 6;
    session.write({ pcm: new Uint8Array(4), sampleCount: 2 });
    await settle();
    expect(events).toEqual([expect.objectContaining({ type: "error", kind: "failed", reason: "upstream_backpressure" })]);
    expect(socket.binaries).toEqual([]);
    expect(socket.terminateCalls).toBe(1);
  });
});

describe("Deepgram result normalization (C-4)", () => {
  it("turns interim results into revisions and is_final into a final with provider timing", async () => {
    const { socket, events } = await open();
    socket.events.message(results({ transcript: "hello", start: 0, duration: 0.5, isFinal: false }));
    socket.events.message(results({ transcript: "hello world", start: 0, duration: 1, isFinal: false }));
    socket.events.message(results({ transcript: "Hello world.", start: 0, duration: 1.25, isFinal: true, speechFinal: true }));
    await settle();
    expect(events).toEqual([
      { type: "interim", text: "hello", range: { startSeconds: 0, endSeconds: 0.5 } },
      { type: "interim", text: "hello world", range: { startSeconds: 0, endSeconds: 1 } },
      { type: "final", text: "Hello world.", range: { startSeconds: 0, endSeconds: 1.25 } },
    ]);
  });

  it("starts a new gateway segment after each final", async () => {
    const { socket, events } = await open();
    socket.events.message(results({ transcript: "one", start: 0, duration: 1, isFinal: false }));
    socket.events.message(results({ transcript: "One.", start: 0, duration: 1, isFinal: true }));
    socket.events.message(results({ transcript: "two", start: 1, duration: 0.5, isFinal: false }));
    socket.events.message(results({ transcript: "Two.", start: 1, duration: 1, isFinal: true }));
    await settle();
    const normalize = createTranscriptNormalizer(SESSION_ID, (range) => range);
    const normalized = events.flatMap((event) => (event.type === "interim" || event.type === "final" ? [normalize(event)] : []));
    expect(normalized.map(({ type, segmentId, revision, text }) => ({ type, segmentId, revision, text }))).toEqual([
      { type: "interim", segmentId: "seg-1", revision: 0, text: "one" },
      { type: "final", segmentId: "seg-1", revision: 1, text: "One." },
      { type: "interim", segmentId: "seg-2", revision: 0, text: "two" },
      { type: "final", segmentId: "seg-2", revision: 1, text: "Two." },
    ]);
  });

  it("drops empty transcripts, retracts an emitted interim with an empty final, and keeps later timing", async () => {
    const { socket, events } = await open();
    socket.events.message(results({ transcript: "", start: 0, duration: 1, isFinal: false }));
    socket.events.message(results({ transcript: " ", start: 0, duration: 1, isFinal: true }));
    socket.events.message(results({ transcript: "uh", start: 1, duration: 0.5, isFinal: false }));
    socket.events.message(results({ transcript: "", start: 1, duration: 1, isFinal: true }));
    socket.events.message(results({ transcript: "Later.", start: 2, duration: 1, isFinal: true }));
    await settle();
    expect(events).toEqual([
      { type: "interim", text: "uh", range: { startSeconds: 1, endSeconds: 1.5 } },
      { type: "final", text: "", range: { startSeconds: 1, endSeconds: 2 } },
      { type: "final", text: "Later.", range: { startSeconds: 2, endSeconds: 3 } },
    ]);
  });

  it("ignores Metadata, UtteranceEnd, SpeechStarted and unknown message types", async () => {
    const { socket, events } = await open();
    for (const message of [METADATA, UTTERANCE_END, SPEECH_STARTED, CONFIGURE_SUCCESS]) socket.events.message(message);
    socket.events.message(results({ transcript: "still open", start: 0, duration: 1, isFinal: false }));
    await settle();
    expect(events).toEqual([{ type: "interim", text: "still open", range: { startSeconds: 0, endSeconds: 1 } }]);
    expect(socket.terminateCalls).toBe(0);
  });

  it.each([
    ["non-JSON text", "not json"],
    ["a message without a type", JSON.stringify({ start: 0 })],
    ["Results without a channel", JSON.stringify({ type: "Results", start: 0, duration: 1, is_final: true })],
    ["Results with negative timing", results({ transcript: "x", start: -1, duration: 1, isFinal: true })],
    ["UtteranceEnd without last_word_end", JSON.stringify({ type: "UtteranceEnd", channel: [0, 1] })],
  ])("maps %s to one provider_error and tears the socket down", async (_name, message) => {
    const { socket, events } = await open();
    socket.events.message(message);
    socket.events.message(results({ transcript: "after", start: 0, duration: 1, isFinal: true }));
    await settle();
    expect(events).toEqual([{ type: "error", kind: "failed", reason: "malformed_message", message: expect.any(String) }]);
    expect(socket.terminateCalls).toBe(1);
  });

  it("maps a provider Error message to provider_error without its description", async () => {
    const { socket, events } = await open();
    socket.events.message(ERROR_MESSAGE);
    await settle();
    expect(events).toEqual([{ type: "error", kind: "failed", reason: "provider_error_message", message: expect.any(String) }]);
    expect(JSON.stringify(events)).not.toContain(PROVIDER_ERROR_DESCRIPTION);
  });
});

describe("Deepgram connection failures (C-5, C-12)", () => {
  it.each([
    [401, "auth_rejected"],
    [403, "auth_rejected"],
    [402, "payment_required"],
    [429, "rate_limited"],
    [500, "provider_server_error"],
    [503, "provider_server_error"],
    [400, "request_rejected"],
  ] as const)("rejects open on an HTTP %i upgrade as %s", async (status, reason) => {
    expect(reasonForUpgradeStatus(status)).toBe(reason);
    const { instance, transport, scheduler } = provider();
    transport.onCreate = (socket) => queueMicrotask(() => socket.events.upgradeRejected(status));
    const error: unknown = await instance.open(CONFIG, () => {}).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ProviderUnavailableError);
    expect(error).toMatchObject({ reason });
    expect(String(error)).not.toContain(FAKE_DEEPGRAM_KEY);
    expect(transport.sockets[0]?.terminateCalls).toBe(1);
    expect(scheduler.pending).toBe(0);
  });

  it("rejects open on a network error and on the open timeout", async () => {
    const failing = provider();
    failing.transport.onCreate = (socket) => queueMicrotask(() => socket.events.error());
    await expect(failing.instance.open(CONFIG, () => {})).rejects.toMatchObject({ reason: "network_error" });

    const silent = provider({ openTimeoutMs: 5_000 });
    const pending = silent.instance.open(CONFIG, () => {});
    silent.scheduler.advance(5_000);
    await expect(pending).rejects.toMatchObject({ reason: "open_timeout" });
    expect(silent.transport.sockets[0]?.terminateCalls).toBe(1);
  });

  it("reports an abrupt close as provider_error and a normal provider close as closed", async () => {
    const abrupt = await open();
    abrupt.socket.events.close(1006);
    await settle();
    expect(abrupt.events).toEqual([{ type: "error", kind: "failed", reason: "abnormal_close", message: expect.any(String) }]);
    expect(abrupt.socket.terminateCalls).toBe(0);
    expect(abrupt.scheduler.pending).toBe(0);
    await abrupt.session.close();
    expect(abrupt.socket.texts).toEqual([]);

    const normal = await open();
    normal.socket.events.close(1000);
    await settle();
    expect(normal.events).toEqual([{ type: "closed" }]);
  });
});

describe("Deepgram close (C-12)", () => {
  it("sends CloseStream, waits for the server flush and close, and releases the socket once", async () => {
    const { session, socket, events, scheduler } = await open();
    socket.respondToCloseStream = true;
    const first = session.close();
    expect(session.close()).toBe(first);
    await first;
    expect(socket.texts).toEqual([JSON.stringify({ type: "CloseStream" })]);
    expect(socket.terminateCalls).toBe(0);
    expect(scheduler.pending).toBe(0);
    // Results flushed after close are not delivered: the gateway stream has already ended.
    socket.events.message(results({ transcript: "late", start: 0, duration: 1, isFinal: true }));
    await settle();
    expect(events).toEqual([]);
  });

  it("terminates the socket once when the flush does not finish in time", async () => {
    const { session, socket, scheduler } = await open({ closeFlushTimeoutMs: 1_500 });
    let resolved = false;
    const closing = session.close().then(() => {
      resolved = true;
    });
    await settle();
    expect(resolved).toBe(false);
    scheduler.advance(1_500);
    await closing;
    expect(socket.terminateCalls).toBe(1);
    socket.events.close(1006);
    await session.close();
    expect(socket.terminateCalls).toBe(1);
    expect(scheduler.pending).toBe(0);
  });
});

describe("Deepgram configuration and secrecy (C-3, C-12)", () => {
  it("requires a key only for deepgram and never serializes it", () => {
    expect(loadConfig({}).deepgram).toBeNull();
    expect(() => loadConfig({ SPEECH_PROVIDER: "deepgram" })).toThrow(/DEEPGRAM_API_KEY/);
    const config = loadConfig({ SPEECH_PROVIDER: "deepgram", DEEPGRAM_API_KEY: FAKE_DEEPGRAM_KEY });
    expect(config.deepgram?.apiKey.reveal()).toBe(FAKE_DEEPGRAM_KEY);
    expect(config.deepgram?.model).toBe("nova-3");
    expect(JSON.stringify(config)).not.toContain(FAKE_DEEPGRAM_KEY);
    expect(inspect(config, { depth: 10 })).not.toContain(FAKE_DEEPGRAM_KEY);
    expect(String(config.deepgram?.apiKey)).toBe("[redacted]");
    expect(createSpeechProvider(config, new FakeScheduler()).name).toBe("deepgram");
  });

  it("rejects a malformed key without echoing it", () => {
    const malformed = "has spaces so it is rejected";
    let error: unknown;
    try {
      loadConfig({ SPEECH_PROVIDER: "deepgram", DEEPGRAM_API_KEY: malformed });
    } catch (cause: unknown) {
      error = cause;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect(String(error)).toContain("DEEPGRAM_API_KEY");
    expect(String(error)).not.toContain(malformed);
  });
});

// ---- Gateway integration over a fake transport -------------------------------------------

let harness: Harness | null = null;

afterEach(async () => {
  await harness?.close();
  harness = null;
});

async function deepgramGateway(onCreate: (socket: FakeProviderSocket) => void) {
  const scheduler = new FakeScheduler();
  const transport = new FakeProviderTransport();
  transport.onCreate = onCreate;
  const deepgram = createDeepgramProvider({ apiKey: new Secret(FAKE_DEEPGRAM_KEY), scheduler, socketFactory: transport.factory });
  harness = await startGateway({ provider: deepgram, scheduler, allowedExtensionIds: [EXTENSION_ID] });
  return { h: harness, transport };
}

describe("gateway with the Deepgram adapter (C-3, C-4, C-12)", () => {
  it("delivers interim then final captions in capture time and closes the upstream stream on client stop", async () => {
    const { h, transport } = await deepgramGateway((socket) => {
      socket.respondToCloseStream = true;
      queueMicrotask(() => socket.events.open());
    });
    const client = await connect(h.url);
    await client.ready();
    const socket = transport.sockets[0];
    if (socket === undefined) throw new Error("no upstream socket");
    const halfSecond = RATE / 2 / FRAME_SAMPLES;
    client.frames(halfSecond, 0, 0);
    // The client dropped 2 s of audio; the provider sees the frames concatenated.
    client.frames(halfSecond, 1_000, 2.5 * RATE);
    await until(() => socket.binaries.length === 2 * halfSecond);

    socket.events.message(results({ transcript: "hello", start: 0, duration: 0.4, isFinal: false }));
    socket.events.message(results({ transcript: "Hello there.", start: 0, duration: 1, isFinal: true }));
    await client.waitFor((m) => m.type === "transcript" && m.event.type === "final");
    const transcripts = client.received.flatMap((m) => (m.type === "transcript" ? [m.event] : []));
    expect(transcripts).toEqual([
      { type: "interim", sessionId: SESSION_ID, segmentId: "seg-1", revision: 0, text: "hello", range: { startSeconds: 0, endSeconds: 0.4 } },
      { type: "final", sessionId: SESSION_ID, segmentId: "seg-1", revision: 1, text: "Hello there.", range: { startSeconds: 0, endSeconds: 3 } },
    ]);

    client.sendJson({ type: "stream.end", protocolVersion: 1, sessionId: SESSION_ID, reason: { code: "client_stop" } });
    expect(await client.closed).toEqual({ code: 1000, reason: "client stop" });
    expect(await h.sessions[0]?.ended).toEqual({ kind: "client_stop" });
    await until(() => socket.texts.includes(JSON.stringify({ type: "CloseStream" })) && h.scheduler.pending === 0);
    expect(socket.terminateCalls).toBe(0);
    expect(transport.sockets).toHaveLength(1);
    expect(JSON.stringify(client.received)).not.toContain(FAKE_DEEPGRAM_KEY);
    expect(h.logs.join("\n")).not.toContain(FAKE_DEEPGRAM_KEY);
    expect(h.logs.join("\n")).not.toContain("Hello there");
  });

  it("keeps a stream whose upstream connection takes 7 s to open and then sends stream.ready (C-5)", async () => {
    const { h, transport } = await deepgramGateway(() => {});
    const client = await connect(h.url);
    client.configure();
    await until(() => transport.sockets.length === 1);
    h.scheduler.advance(7_000);
    expect(h.sessions[0]?.endState).toBeNull();
    transport.sockets[0]?.events.open();
    const first = await client.waitFor((m) => m.type === "stream.ready" || m.type === "stream.end");
    expect(first).toEqual({ type: "stream.ready", protocolVersion: 1, seq: 0, sessionId: SESSION_ID });
    expect(h.sessions[0]?.phase).toBe("ready");
  });

  it("maps a rejected upgrade to provider_unavailable without leaking the key or provider details", async () => {
    const { h, transport } = await deepgramGateway((socket) => queueMicrotask(() => socket.events.upgradeRejected(401)));
    const client = await connect(h.url);
    client.configure();
    const end = await client.end();
    expect(end.reason.code).toBe("provider_unavailable");
    expect((await client.closed).code).toBe(1011);
    expect(client.received.some((m) => m.type === "stream.ready")).toBe(false);
    expect(transport.sockets[0]?.terminateCalls).toBe(1);
    const logs = h.logs.join("\n");
    expect(logs).toContain("auth_rejected");
    expect(logs).not.toContain(FAKE_DEEPGRAM_KEY);
    expect(JSON.stringify(client.received)).not.toContain(FAKE_DEEPGRAM_KEY);
  });

  it("refuses a sample rate the provider does not accept before opening an upstream connection", async () => {
    const { h, transport } = await deepgramGateway(() => {});
    const client = await connect(h.url);
    client.configure({ sampleRateHz: 96_000 });
    expect((await client.end()).reason.code).toBe("unsupported_sample_rate");
    expect(transport.sockets).toEqual([]);
  });

  it("maps a malformed provider message mid-stream to provider_error", async () => {
    const { h, transport } = await deepgramGateway((socket) => queueMicrotask(() => socket.events.open()));
    const client = await connect(h.url);
    await client.ready();
    transport.sockets[0]?.events.message(JSON.stringify({ type: "Results", start: "zero" }));
    const end = await client.end();
    expect(end.reason.code).toBe("provider_error");
    expect((await client.closed).code).toBe(1011);
    expect(h.logs.join("\n")).toContain("malformed_message");
  });
});
