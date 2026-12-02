/**
 * One gateway stream: one WebSocket, one protocol-v1 session, at most one provider stream
 * (C-3, C-4, C-5, C-12).
 *
 * Lifecycle: awaiting_configure -> opening -> ready -> ended (any phase can end).
 * - awaiting_configure: only `stream.configure` is valid; the configure deadline
 *   (`configureTimeoutMs`, `not_configured`) applies.
 * - opening: authorizer (credential and grant capacity), process slot and provider consulted;
 *   audio is not yet accepted. An accepted configure cancels the configure deadline and arms the
 *   opening deadline (`openingTimeoutMs`, `provider_unavailable`), so a slow provider open is
 *   bounded by its own timer instead of being reported as a missing configure. The opening
 *   deadline sits above the provider adapter's own open timeout and below the client's
 *   stream-ready wait, so the most specific timer reports each failure.
 * - ready: the opening deadline is replaced by the session-duration deadline; `stream.ready` sent;
 *   audio frames are validated, counted against the grant quota, mapped and written upstream;
 *   provider results are normalized and sent as `transcript`.
 * - ended: terminal. Reached exactly once; cleanup then clears timers, closes the provider
 *   session once, and releases the grant lease and the process slot once each. Every
 *   gateway-initiated end sends a typed `stream.end` before closing the socket.
 *
 * Logs contain counts and codes only: never audio, transcript text, session IDs or credentials.
 */
import {
  createSequenceCounter,
  gatewayClientMessageSchema,
  parseMessage,
  PROTOCOL_VERSION,
  type GatewayEndCode,
  type GatewayEndReason,
  type GatewayServerMessage,
  type StreamConfigureMessage,
} from "@accessibility/core/speech-protocol";
import type { StreamAuthorizer, StreamLease } from "../auth/stream-authorizer";
import type { GatewayLimits } from "../config";
import { AudioFrameValidator } from "../protocol/frame-validator";
import { negotiateConfigure } from "../protocol/negotiation";
import {
  ProviderUnavailableError,
  type SpeechProvider,
  type SpeechProviderEvent,
  type SpeechProviderSession,
} from "../providers/speech-provider";
import { CaptureTimeline } from "./capture-timeline";
import type { CancelTimer, Scheduler } from "./scheduler";
import type { SessionRegistry, SessionSlot } from "./session-registry";
import { createTranscriptNormalizer, type TranscriptNormalizer } from "./transcript-normalizer";

export interface StreamTransport {
  sendText(text: string): void;
  close(code: number, reason: string): void;
}

/** Structured log sink; fields are counts, codes and booleans only. */
export interface GatewayLogger {
  info(fields: Readonly<Record<string, string | number | boolean>>, message: string): void;
  warn(fields: Readonly<Record<string, string | number | boolean>>, message: string): void;
}

export interface StreamSessionDeps {
  readonly transport: StreamTransport;
  readonly scheduler: Scheduler;
  readonly provider: SpeechProvider;
  readonly authorizer: StreamAuthorizer;
  readonly registry: SessionRegistry;
  readonly limits: GatewayLimits;
  readonly logger: GatewayLogger;
  /** Origin header, already evaluated by the origin policy. */
  readonly origin: string | undefined;
  readonly originAllowed: boolean;
}

export type StreamPhase = "awaiting_configure" | "opening" | "ready" | "ended";

export type StreamEnd =
  | { readonly kind: "gateway"; readonly reason: GatewayEndReason }
  | { readonly kind: "client_stop" }
  | { readonly kind: "disconnected" };

/** WebSocket close codes per gateway end code. */
export function closeCodeFor(code: GatewayEndCode): number {
  switch (code) {
    case "frame_too_large":
      return 1009;
    case "server_busy":
    case "concurrency_limit":
      return 1013;
    case "provider_error":
    case "provider_unavailable":
      return 1011;
    case "server_shutdown":
      return 1001;
    default:
      return 1008;
  }
}

export class StreamSession {
  readonly #deps: StreamSessionDeps;
  readonly #nextSeq = createSequenceCounter();
  #phase: StreamPhase = "awaiting_configure";
  #sessionId: string | null = null;
  #config: StreamConfigureMessage | null = null;
  #frames: AudioFrameValidator;
  #timeline: CaptureTimeline | null = null;
  #normalize: TranscriptNormalizer | null = null;
  #slot: SessionSlot | null = null;
  #lease: StreamLease | null = null;
  #provider: SpeechProviderSession | null = null;
  #maxSessionMs: number;
  #readyAt = 0;
  #lastActivity = 0;
  #cancelDeadline: CancelTimer | null = null;
  #cancelIdle: CancelTimer | null = null;
  #end: StreamEnd | null = null;
  readonly #counts = { frames: 0, audioBytes: 0, transcripts: 0, droppedProviderEvents: 0 };
  readonly #ended: Promise<StreamEnd>;
  #resolveEnded: (end: StreamEnd) => void = () => {};

  constructor(deps: StreamSessionDeps) {
    this.#deps = deps;
    this.#frames = new AudioFrameValidator(deps.limits.maxFrameBytes);
    this.#maxSessionMs = deps.limits.maxSessionMs;
    this.#ended = new Promise((resolve) => {
      this.#resolveEnded = resolve;
    });
  }

  get phase(): StreamPhase {
    return this.#phase;
  }

  /** Resolves once, after cleanup ran. */
  get ended(): Promise<StreamEnd> {
    return this.#ended;
  }

  /** Call once the socket is open. Rejects disallowed origins before reading any message. */
  start(): void {
    if (!this.#deps.originAllowed) {
      this.#endWith("origin_not_allowed", "Only allowed browser-extension origins may stream.");
      return;
    }
    this.#cancelDeadline = this.#deps.scheduler.setTimeout(
      () => this.#endWith("not_configured", "stream.configure was not received in time."),
      this.#deps.limits.configureTimeoutMs,
    );
  }

  handleText(text: string, byteLength: number): void {
    if (this.#phase === "ended") return;
    this.#touch();
    if (byteLength > this.#deps.limits.maxTextBytes) {
      this.#endWith("frame_too_large", `Text messages are limited to ${this.#deps.limits.maxTextBytes} bytes.`);
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      // A JSON syntax error carries nothing useful beyond "not JSON"; its message may echo input.
      this.#endWith("malformed_message", "Malformed JSON.");
      return;
    }
    if (typeof json === "object" && json !== null && "type" in json && json.type === "stream.configure") {
      this.#configure(json);
      return;
    }
    const parsed = parseMessage(gatewayClientMessageSchema, json);
    if (!parsed.ok) {
      if (parsed.rejection === "unsupported_version") this.#endWith("unsupported_version", "Only protocol version 1 is supported.");
      else this.#endWith("malformed_message", `Invalid client message (${parsed.detail}).`);
      return;
    }
    const message = parsed.value;
    if (this.#phase !== "ready") {
      this.#endWith("not_configured", `${message.type} received before stream.ready.`);
      return;
    }
    if (message.sessionId !== this.#sessionId) {
      this.#endWith("stale_session", `${message.type} names another session.`);
      return;
    }
    // `stream.configure` never reaches this point: it is routed to #configure above.
    switch (message.type) {
      case "stream.end":
        this.#finish({ kind: "client_stop" });
        return;
      case "audio.frame": {
        const rejection = this.#frames.acceptHeader(message);
        if (rejection !== null) this.#endWith(rejection.code, rejection.message);
        return;
      }
    }
  }

  handleBinary(payload: Uint8Array): void {
    if (this.#phase === "ended") return;
    this.#touch();
    if (this.#phase !== "ready") {
      this.#endWith("not_configured", "Audio received before stream.ready.");
      return;
    }
    const verdict = this.#frames.acceptPayload(payload.byteLength);
    if (!verdict.ok) {
      this.#endWith(verdict.reason.code, verdict.reason.message);
      return;
    }
    const timeline = this.#timeline;
    const provider = this.#provider;
    const lease = this.#lease;
    const config = this.#config;
    if (timeline === null || provider === null || lease === null || config === null) return;
    timeline.append(verdict.header.startSample, verdict.header.sampleCount);
    this.#counts.frames += 1;
    this.#counts.audioBytes += payload.byteLength;
    if (timeline.receivedSeconds * 1000 > this.#maxSessionMs) {
      this.#endWith("session_duration_exceeded", "The stream reached its maximum audio duration.");
      return;
    }
    // Received audio counts against the grant even if this frame is the one that exhausts it.
    if (!lease.consumeAudio((verdict.header.sampleCount * 1000) / config.sampleRateHz)) {
      this.#endWith("quota_exhausted", "This access grant has used its audio quota.");
      return;
    }
    provider.write({ pcm: payload, sampleCount: verdict.header.sampleCount });
  }

  /** The socket closed or errored. No message can be delivered any more. */
  handleTransportClosed(): void {
    this.#finish({ kind: "disconnected" });
  }

  /** Gateway process is shutting down. */
  shutdown(): void {
    this.#endWith("server_shutdown", "The gateway is shutting down.");
  }

  // ---- Negotiation and admission ---------------------------------------------------------

  #configure(raw: object): void {
    if (this.#phase !== "awaiting_configure") {
      this.#endWith("invalid_configuration", "Stream is already configured.");
      return;
    }
    const negotiation = negotiateConfigure(raw, this.#deps.limits);
    if (!negotiation.ok) {
      this.#endWith(negotiation.reason.code, negotiation.reason.message);
      return;
    }
    // The provider's format check runs before any credential, slot or upstream connection is used.
    const { encoding, sampleRateHz, channels, language } = negotiation.config;
    const support = this.#deps.provider.supports({ encoding, sampleRateHz, channels, language });
    if (!support.ok) {
      this.#endWith(support.code, support.message);
      return;
    }
    this.#phase = "opening";
    // Hand the configure deadline over to the opening deadline. It shares the deadline slot, so
    // #admit cancels it on ready and #finish cancels it on every other end. A provider that opens
    // after this fires is closed by the late-open check in #admit.
    this.#cancelDeadline?.();
    this.#cancelDeadline = this.#deps.scheduler.setTimeout(
      () => this.#endWith("provider_unavailable", "The speech provider did not start in time."),
      this.#deps.limits.openingTimeoutMs,
    );
    // The credential is used once for admission and not kept on the session.
    const { credential, ...config } = negotiation.config;
    this.#config = config;
    this.#sessionId = config.sessionId;
    void this.#admit(config, credential).catch((cause: unknown) => {
      this.#deps.logger.warn({ error: cause instanceof Error ? cause.name : "unknown" }, "stream admission failed");
      this.#endWith("provider_unavailable", "The speech provider could not be started.");
    });
  }

  async #admit(config: StreamConfigureMessage, credential: string | undefined): Promise<void> {
    // Authorize before taking a process slot, so unauthenticated clients never hold one.
    const authorization = await this.#deps.authorizer.authorize({
      origin: this.#deps.origin ?? "",
      sessionId: config.sessionId,
      credential,
    });
    if (!authorization.ok) {
      this.#endWith(authorization.code, authorization.message);
      return;
    }
    if (this.#isEnded()) {
      this.#releaseOnce(authorization.lease, "lease");
      return;
    }
    this.#lease = authorization.lease;
    if (authorization.lease.maxSessionMs !== undefined) {
      this.#maxSessionMs = Math.min(this.#maxSessionMs, authorization.lease.maxSessionMs);
    }

    const slot = this.#deps.registry.tryReserve();
    if (slot === null) {
      this.#endWith("server_busy", "The gateway is at its concurrent stream limit.");
      return;
    }
    this.#slot = slot;

    const timeline = new CaptureTimeline(config.sampleRateHz);
    let provider: SpeechProviderSession;
    try {
      provider = await this.#deps.provider.open(
        { encoding: config.encoding, sampleRateHz: config.sampleRateHz, channels: config.channels, language: config.language },
        (event) => this.#onProviderEvent(event),
      );
    } catch (cause: unknown) {
      // The reason is a fixed code (e.g. auth_rejected); the error message is not logged.
      const reason = cause instanceof ProviderUnavailableError ? cause.reason : "unknown";
      this.#deps.logger.warn({ error: cause instanceof Error ? cause.name : "unknown", reason }, "provider open failed");
      this.#endWith("provider_unavailable", "The speech provider is unavailable.");
      return;
    }
    if (this.#isEnded()) {
      // The client left while the provider was opening: close it now, exactly once.
      this.#closeProvider(provider);
      return;
    }
    this.#provider = provider;
    this.#timeline = timeline;
    this.#normalize = createTranscriptNormalizer(config.sessionId, (range) => timeline.toCaptureRange(range));

    this.#cancelDeadline?.();
    const { scheduler } = this.#deps;
    this.#readyAt = scheduler.now();
    this.#touch();
    this.#phase = "ready";
    this.#send({ type: "stream.ready", protocolVersion: PROTOCOL_VERSION, seq: this.#nextSeq(), sessionId: config.sessionId });
    if (this.#isEnded()) return;
    this.#cancelDeadline = scheduler.setTimeout(
      () => this.#endWith("session_duration_exceeded", "The stream reached its maximum duration."),
      this.#maxSessionMs,
    );
    this.#armIdle(this.#deps.limits.idleTimeoutMs);
  }

  /** Re-reads the phase after an await, where the stream may have ended concurrently. */
  #isEnded(): boolean {
    return this.#phase === "ended";
  }

  // ---- Timers ----------------------------------------------------------------------------

  #touch(): void {
    this.#lastActivity = this.#deps.scheduler.now();
  }

  /** One idle timer per window; activity moves the deadline instead of creating timers per message. */
  #armIdle(delayMs: number): void {
    this.#cancelIdle = this.#deps.scheduler.setTimeout(() => {
      if (this.#phase !== "ready") return;
      const idleFor = this.#deps.scheduler.now() - this.#lastActivity;
      const remaining = this.#deps.limits.idleTimeoutMs - idleFor;
      if (remaining <= 0) this.#endWith("idle_timeout", "No audio or messages were received in time.");
      else this.#armIdle(remaining);
    }, delayMs);
  }

  // ---- Provider events -------------------------------------------------------------------

  #onProviderEvent(event: SpeechProviderEvent): void {
    if (this.#phase !== "ready" || this.#normalize === null || this.#sessionId === null) {
      this.#counts.droppedProviderEvents += 1;
      return;
    }
    switch (event.type) {
      case "interim":
      case "final": {
        const transcriptEvent = this.#normalize(event);
        this.#counts.transcripts += 1;
        this.#send({
          type: "transcript",
          protocolVersion: PROTOCOL_VERSION,
          seq: this.#nextSeq(),
          sessionId: this.#sessionId,
          event: transcriptEvent,
        });
        return;
      }
      case "error":
        this.#deps.logger.warn({ kind: event.kind, reason: event.reason }, "provider stream failed");
        this.#endWith(
          event.kind === "unavailable" ? "provider_unavailable" : "provider_error",
          event.kind === "unavailable" ? "The speech provider is unavailable." : "The speech provider failed.",
        );
        return;
      case "closed":
        this.#endWith("provider_unavailable", "The speech provider ended the stream.");
        return;
    }
  }

  // ---- Ending and cleanup ----------------------------------------------------------------

  #send(message: GatewayServerMessage): void {
    try {
      this.#deps.transport.sendText(JSON.stringify(message));
    } catch (cause: unknown) {
      this.#deps.logger.warn({ error: cause instanceof Error ? cause.name : "unknown" }, "gateway send failed");
      this.#finish({ kind: "disconnected" });
    }
  }

  #endWith(code: GatewayEndCode, message: string): void {
    this.#finish({ kind: "gateway", reason: { code, message } });
  }

  #finish(end: StreamEnd): void {
    if (this.#phase === "ended") return;
    this.#phase = "ended";
    this.#end = end;
    this.#cancelDeadline?.();
    this.#cancelIdle?.();
    this.#cancelDeadline = null;
    this.#cancelIdle = null;

    if (end.kind === "gateway") {
      try {
        this.#deps.transport.sendText(
          JSON.stringify({
            type: "stream.end",
            protocolVersion: PROTOCOL_VERSION,
            seq: this.#nextSeq(),
            sessionId: this.#sessionId,
            reason: end.reason,
          } satisfies GatewayServerMessage),
        );
      } catch (cause: unknown) {
        this.#deps.logger.warn({ error: cause instanceof Error ? cause.name : "unknown" }, "stream.end send failed");
      }
    }
    if (end.kind !== "disconnected") {
      try {
        if (end.kind === "gateway") this.#deps.transport.close(closeCodeFor(end.reason.code), end.reason.code);
        else this.#deps.transport.close(1000, "client stop");
      } catch (cause: unknown) {
        this.#deps.logger.warn({ error: cause instanceof Error ? cause.name : "unknown" }, "socket close failed");
      }
    }

    const provider = this.#provider;
    this.#provider = null;
    if (provider !== null) this.#closeProvider(provider);
    const lease = this.#lease;
    this.#lease = null;
    if (lease !== null) this.#releaseOnce(lease, "lease");
    const slot = this.#slot;
    this.#slot = null;
    if (slot !== null) this.#releaseOnce(slot, "slot");
    this.#timeline = null;
    this.#normalize = null;

    this.#deps.logger.info(
      {
        end: end.kind === "gateway" ? end.reason.code : end.kind,
        configured: this.#config !== null,
        frames: this.#counts.frames,
        audioBytes: this.#counts.audioBytes,
        transcripts: this.#counts.transcripts,
        droppedProviderEvents: this.#counts.droppedProviderEvents,
        streamMs: this.#readyAt === 0 ? 0 : this.#deps.scheduler.now() - this.#readyAt,
      },
      "stream ended",
    );
    this.#resolveEnded(end);
  }

  #closeProvider(provider: SpeechProviderSession): void {
    const report = (cause: unknown): void => {
      this.#deps.logger.warn({ error: cause instanceof Error ? cause.name : "unknown" }, "provider close failed");
    };
    try {
      provider.close().catch(report);
    } catch (cause: unknown) {
      report(cause);
    }
  }

  #releaseOnce(resource: { release(): void }, label: string): void {
    try {
      resource.release();
    } catch (cause: unknown) {
      this.#deps.logger.warn({ resource: label, error: cause instanceof Error ? cause.name : "unknown" }, "release failed");
    }
  }

  /** Terminal outcome, or null while the stream is live. */
  get endState(): StreamEnd | null {
    return this.#end;
  }
}
