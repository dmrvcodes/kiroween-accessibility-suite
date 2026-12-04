import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import {
  gatewayServerMessageSchema,
  PROTOCOL_VERSION,
  type AudioFrameHeader,
  type GatewayServerMessage,
  type StreamConfigureMessage,
} from "@accessibility/core/speech-protocol";
import type { FastifyInstance } from "fastify";
import { WebSocket } from "ws";
import { createGatewayAccess, type GatewayAccess } from "../src/auth/create-access";
import { createDevAllowAllAuthorizer, type StreamAuthorizer } from "../src/auth/stream-authorizer";
import { DEFAULT_ACCESS, DEFAULT_LIMITS, type AccessConfig, type GatewayConfig, type GatewayLimits } from "../src/config";
import { createFakeSpeechProvider, type FakeProviderOptions } from "../src/providers/fake-provider";
import type { SpeechProvider } from "../src/providers/speech-provider";
import type { CancelTimer, Scheduler } from "../src/sessions/scheduler";
import { buildServer } from "../src/server";
import type { StreamSession } from "../src/sessions/stream-session";

export const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
export const SESSION_ID = "session-1";
export const RATE = 16_000;
/** 20 ms at 16 kHz. */
export const FRAME_SAMPLES = 320;

/** Deterministic clock and timers; nothing fires until `advance`. */
export class FakeScheduler implements Scheduler {
  #now = 1_000_000;
  #nextId = 0;
  readonly #timers = new Map<number, { at: number; callback: () => void }>();

  now(): number {
    return this.#now;
  }

  setTimeout(callback: () => void, delayMs: number): CancelTimer {
    const id = this.#nextId++;
    this.#timers.set(id, { at: this.#now + delayMs, callback });
    return () => this.#timers.delete(id);
  }

  get pending(): number {
    return this.#timers.size;
  }

  advance(ms: number): void {
    const target = this.#now + ms;
    for (;;) {
      let next: [number, { at: number; callback: () => void }] | undefined;
      for (const entry of this.#timers) if (entry[1].at <= target && (next === undefined || entry[1].at < next[1].at)) next = entry;
      if (next === undefined) break;
      this.#timers.delete(next[0]);
      this.#now = next[1].at;
      next[1].callback();
    }
    this.#now = target;
  }
}

export interface Harness {
  readonly app: FastifyInstance;
  readonly url: string;
  readonly scheduler: FakeScheduler;
  readonly provider: SpeechProvider;
  readonly sessions: StreamSession[];
  readonly logs: string[];
  /** Set when the harness runs in grants mode (`options.access`). */
  readonly access: GatewayAccess | null;
  close(): Promise<void>;
}

export interface HarnessOptions {
  readonly limits?: Partial<GatewayLimits>;
  readonly allowedExtensionIds?: readonly string[];
  readonly provider?: SpeechProvider;
  /** Shares one fake clock between the gateway and a provider built by the test. */
  readonly scheduler?: FakeScheduler;
  readonly fake?: FakeProviderOptions;
  readonly authorizer?: StreamAuthorizer;
  /** Runs the real grants mode with this access configuration (merged over the defaults). */
  readonly access?: Partial<AccessConfig>;
}

export async function startGateway(options: HarnessOptions = {}): Promise<Harness> {
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    production: false,
    provider: "fake",
    deepgram: null,
    allowedExtensionIds: options.allowedExtensionIds ?? [],
    limits: { ...DEFAULT_LIMITS, ...options.limits },
    access: { ...DEFAULT_ACCESS, ...options.access },
    tts: { enabled: false, maxRequestCharacters: 240, maxTotalCharacters: 50_000, maxRequestsPerMinute: 20 },
  };
  const scheduler = options.scheduler ?? new FakeScheduler();
  const access = options.access === undefined ? null : createGatewayAccess(config, () => scheduler.now());
  const provider = options.provider ?? createFakeSpeechProvider(options.fake);
  const sessions: StreamSession[] = [];
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      logs.push(chunk.toString("utf8"));
      callback();
    },
  });
  const app = await buildServer({
    config,
    provider,
    authorizer: options.authorizer ?? access?.authorizer ?? createDevAllowAllAuthorizer({ production: false }),
    credentials: access?.credentials ?? null,
    scheduler,
    logger: { level: "debug", stream },
    onSession: (session) => sessions.push(session),
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return { app, url: `ws://127.0.0.1:${port}/stream`, scheduler, provider, sessions, logs, access, close: () => app.close() };
}

/** A protocol-v1 test client over a real loopback WebSocket. */
export class TestClient {
  readonly socket: WebSocket;
  readonly received: GatewayServerMessage[] = [];
  readonly invalid: unknown[] = [];
  readonly opened: Promise<void>;
  readonly closed: Promise<{ code: number; reason: string }>;
  #waiters: { predicate: (m: GatewayServerMessage) => boolean; resolve: (m: GatewayServerMessage) => void }[] = [];

  constructor(url: string, origin: string | null = EXTENSION_ORIGIN) {
    this.socket = new WebSocket(url, origin === null ? {} : { origin });
    this.opened = new Promise((resolve, reject) => {
      this.socket.once("open", () => resolve());
      this.socket.once("error", reject);
    });
    this.closed = new Promise((resolve) => {
      this.socket.once("close", (code, reason) => resolve({ code, reason: reason.toString("utf8") }));
    });
    this.socket.on("message", (data, isBinary) => {
      if (isBinary) {
        this.invalid.push("binary");
        return;
      }
      const parsed = gatewayServerMessageSchema.safeParse(JSON.parse(String(data)));
      if (!parsed.success) {
        this.invalid.push(data);
        return;
      }
      this.received.push(parsed.data);
      this.#waiters = this.#waiters.filter((waiter) => {
        if (!waiter.predicate(parsed.data)) return true;
        waiter.resolve(parsed.data);
        return false;
      });
    });
  }

  waitFor(predicate: (m: GatewayServerMessage) => boolean): Promise<GatewayServerMessage> {
    const existing = this.received.find(predicate);
    if (existing !== undefined) return Promise.resolve(existing);
    return new Promise((resolve) => this.#waiters.push({ predicate, resolve }));
  }

  async end(): Promise<Extract<GatewayServerMessage, { type: "stream.end" }>> {
    const message = await this.waitFor((m) => m.type === "stream.end");
    if (message.type !== "stream.end") throw new Error("unreachable");
    return message;
  }

  sendJson(value: unknown): void {
    this.socket.send(JSON.stringify(value));
  }

  configure(overrides: Record<string, unknown> = {}): void {
    const configure: StreamConfigureMessage = {
      type: "stream.configure",
      protocolVersion: PROTOCOL_VERSION,
      sessionId: SESSION_ID,
      encoding: "pcm_s16le",
      sampleRateHz: RATE,
      channels: 1,
      language: "en",
    };
    this.sendJson({ ...configure, ...overrides });
  }

  async ready(overrides: Record<string, unknown> = {}): Promise<void> {
    this.configure(overrides);
    await this.waitFor((m) => m.type === "stream.ready");
  }

  header(seq: number, startSample: number, sampleCount = FRAME_SAMPLES, overrides: Record<string, unknown> = {}): void {
    const header: AudioFrameHeader = {
      type: "audio.frame",
      protocolVersion: PROTOCOL_VERSION,
      sessionId: SESSION_ID,
      seq,
      byteLength: sampleCount * 2,
      startSample,
      sampleCount,
    };
    this.sendJson({ ...header, ...overrides });
  }

  frame(seq: number, startSample: number, sampleCount = FRAME_SAMPLES): void {
    this.header(seq, startSample, sampleCount);
    this.socket.send(new Uint8Array(sampleCount * 2));
  }

  /** Sends `count` contiguous frames starting at `firstSeq`/`firstSample`. */
  frames(count: number, firstSeq = 0, firstSample = 0): void {
    for (let i = 0; i < count; i += 1) this.frame(firstSeq + i, firstSample + i * FRAME_SAMPLES);
  }
}

export async function connect(url: string, origin: string | null = EXTENSION_ORIGIN): Promise<TestClient> {
  const client = new TestClient(url, origin);
  await client.opened;
  return client;
}

/** Yields to the event loop until `predicate` holds (I/O-driven; no fixed sleeps). */
export async function until(predicate: () => boolean, maxTurns = 10_000): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("condition not reached");
}
