/**
 * Deepgram live-streaming adapter (C-3, C-4, C-5, C-12): the first real `SpeechProvider`.
 *
 * Contract used (Deepgram docs, read 2026-11-23):
 * - `wss://api.deepgram.com/v1/listen` with query parameters `encoding=linear16`,
 *   `sample_rate`, `channels=1`, `language`, `model`, `interim_results=true`, `punctuate`,
 *   `smart_format`; header `Authorization: Token <key>`
 *   (https://developers.deepgram.com/reference/speech-to-text/listen-streaming).
 * - Audio is sent as binary frames. `{"type":"KeepAlive"}` text frames keep a silent stream
 *   open; without audio or KeepAlive for 10 s the server closes it
 *   (https://developers.deepgram.com/docs/audio-keep-alive).
 * - `{"type":"CloseStream"}` makes the server flush remaining results, send `Metadata` and
 *   close (https://developers.deepgram.com/docs/close-stream).
 * - `Results` carry `is_final`, `start` and `duration` in seconds of received audio, and
 *   `channel.alternatives[0].transcript`.
 * - Fatal provider failures arrive as a non-1000 close frame without an `Error` message. An
 *   `Error` message (e.g. `SchemaError` for an unparsable client text frame) leaves the
 *   socket open, but this adapter only sends KeepAlive and CloseStream, so any `Error` means
 *   the contract changed; it is treated as fatal (`provider_error`) instead of being ignored.
 *
 * Normalization: a non-final result revises the current utterance (`interim`); a final result
 * ends it (`final`), and the gateway normalizer opens the next segment. Empty interims are
 * dropped. An empty final is dropped too, unless an interim of the same utterance was already
 * emitted; then it is sent as an empty `final` so the client removes that provisional text.
 * Provider timestamps are already "seconds of concatenated received audio", which is what the
 * gateway `CaptureTimeline` maps back to capture time.
 *
 * Privacy: the API key is only placed in the upgrade header. Provider payloads, close reasons,
 * HTTP bodies and error descriptions are never forwarded or logged; failures become a
 * `ProviderFailureReason` code. Audio frames are copied into the send queue and not retained.
 */
import type { Scheduler, CancelTimer } from "../../sessions/scheduler";
import type { Secret } from "../../secret";
import {
  ProviderUnavailableError,
  type ProviderAudioFrame,
  type ProviderFailureReason,
  type ProviderFormatSupport,
  type SpeechProvider,
  type SpeechProviderEvent,
  type SpeechProviderListener,
  type SpeechProviderSession,
  type SpeechProviderStreamConfig,
} from "../speech-provider";
import { CLOSE_STREAM_MESSAGE, KEEP_ALIVE_MESSAGE, parseDeepgramMessage } from "./deepgram-messages";
import { createWsSocketFactory, type ProviderSocket, type ProviderSocketFactory } from "./provider-socket";

export const DEEPGRAM_LISTEN_URL = "wss://api.deepgram.com/v1/listen";
export const DEEPGRAM_DEFAULT_MODEL = "nova-3";
/**
 * Adapter policy: linear16 rates the adapter forwards. Deepgram documents `sample_rate` as
 * required for raw audio without listing a range; 8–48 kHz covers telephone audio and the
 * 44.1/48 kHz rates AudioContext normally uses. Higher rates are refused before connecting.
 */
export const DEEPGRAM_MIN_SAMPLE_RATE_HZ = 8_000;
export const DEEPGRAM_MAX_SAMPLE_RATE_HZ = 48_000;

export interface DeepgramProviderOptions {
  readonly apiKey: Secret;
  readonly model?: string;
  readonly scheduler: Scheduler;
  /** Defaults to a `ws` client. Tests inject a fake transport. */
  readonly socketFactory?: ProviderSocketFactory;
  readonly url?: string;
  /** Time allowed for the upgrade to complete. */
  readonly openTimeoutMs?: number;
  /** KeepAlive is sent when nothing was sent for this long (Deepgram recommends 3–5 s). */
  readonly keepAliveMs?: number;
  /** After CloseStream, time allowed for the server to flush and close before teardown. */
  readonly closeFlushTimeoutMs?: number;
  /** Queued-but-unsent bytes above which the stream fails instead of growing memory. */
  readonly maxBufferedBytes?: number;
}

/** Maps the negotiated gateway format to Deepgram's `encoding`, or explains the refusal. */
export function deepgramFormatSupport(config: SpeechProviderStreamConfig): ProviderFormatSupport {
  // The port type admits only pcm_s16le mono today; the runtime check keeps the mapping explicit.
  const encoding: string = config.encoding;
  const channels: number = config.channels;
  if (encoding !== "pcm_s16le" || channels !== 1) {
    return { ok: false, code: "unsupported_encoding", message: "The speech provider accepts only pcm_s16le mono audio." };
  }
  const rate = config.sampleRateHz;
  if (!Number.isInteger(rate) || rate < DEEPGRAM_MIN_SAMPLE_RATE_HZ || rate > DEEPGRAM_MAX_SAMPLE_RATE_HZ) {
    return {
      ok: false,
      code: "unsupported_sample_rate",
      message: `The speech provider accepts ${DEEPGRAM_MIN_SAMPLE_RATE_HZ}–${DEEPGRAM_MAX_SAMPLE_RATE_HZ} Hz audio.`,
    };
  }
  return { ok: true };
}

export function deepgramListenUrl(base: string, model: string, config: SpeechProviderStreamConfig): string {
  const url = new URL(base);
  const params: Record<string, string> = {
    model,
    language: config.language,
    encoding: "linear16",
    sample_rate: String(config.sampleRateHz),
    channels: String(config.channels),
    interim_results: "true",
    punctuate: "true",
    smart_format: "true",
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export function reasonForUpgradeStatus(status: number): ProviderFailureReason {
  if (status === 401 || status === 403) return "auth_rejected";
  if (status === 402) return "payment_required";
  if (status === 429) return "rate_limited";
  if (status >= 500 && status <= 599) return "provider_server_error";
  return "request_rejected";
}

export function createDeepgramProvider(options: DeepgramProviderOptions): SpeechProvider {
  const settings: SessionSettings = {
    scheduler: options.scheduler,
    openTimeoutMs: options.openTimeoutMs ?? 10_000,
    keepAliveMs: options.keepAliveMs ?? 3_000,
    closeFlushTimeoutMs: options.closeFlushTimeoutMs ?? 1_500,
    maxBufferedBytes: options.maxBufferedBytes ?? 1024 * 1024,
  };
  const factory = options.socketFactory ?? createWsSocketFactory({ handshakeTimeoutMs: settings.openTimeoutMs });
  const base = options.url ?? DEEPGRAM_LISTEN_URL;
  const model = options.model ?? DEEPGRAM_DEFAULT_MODEL;
  return {
    name: "deepgram",
    supports: deepgramFormatSupport,
    open(config, listener) {
      const support = deepgramFormatSupport(config);
      if (!support.ok) return Promise.reject(new ProviderUnavailableError("request_rejected", support.message));
      const session = new DeepgramSession(settings, listener);
      return session.connect(factory, {
        url: deepgramListenUrl(base, model, config),
        headers: { Authorization: `Token ${options.apiKey.reveal()}` },
      });
    },
  };
}

interface SessionSettings {
  readonly scheduler: Scheduler;
  readonly openTimeoutMs: number;
  readonly keepAliveMs: number;
  readonly closeFlushTimeoutMs: number;
  readonly maxBufferedBytes: number;
}

/**
 * connecting -> open -> closing -> closed, or -> provider_ended (open failure, provider
 * error or provider-initiated close, reported once).
 * The socket is released (closed by the server, or terminated by us) exactly once.
 */
type Phase = "connecting" | "open" | "closing" | "provider_ended" | "closed";

class DeepgramSession implements SpeechProviderSession {
  readonly #settings: SessionSettings;
  readonly #listener: SpeechProviderListener;
  #phase: Phase = "connecting";
  #socket: ProviderSocket | null = null;
  #socketGone = false;
  #cancelOpen: CancelTimer | null = null;
  #cancelKeepAlive: CancelTimer | null = null;
  #cancelFlush: CancelTimer | null = null;
  #lastSentAt = 0;
  /** An interim of the current utterance has been emitted and not yet finalized. */
  #interimShown = false;
  #closing: Promise<void> | null = null;
  #resolveClosed: () => void = () => {};
  #settleOpen: ((error: ProviderUnavailableError | null) => void) | null = null;

  constructor(settings: SessionSettings, listener: SpeechProviderListener) {
    this.#settings = settings;
    this.#listener = listener;
  }

  connect(factory: ProviderSocketFactory, request: { url: string; headers: Record<string, string> }): Promise<SpeechProviderSession> {
    return new Promise((resolve, reject) => {
      this.#settleOpen = (error) => {
        this.#settleOpen = null;
        this.#cancelOpen?.();
        this.#cancelOpen = null;
        if (error === null) resolve(this);
        else reject(error);
      };
      this.#cancelOpen = this.#settings.scheduler.setTimeout(
        () => this.#failOpen("open_timeout", "The speech provider did not accept the connection in time."),
        this.#settings.openTimeoutMs,
      );
      try {
        this.#socket = factory(request, {
          open: () => this.#onOpen(),
          message: (text) => this.#onMessage(text),
          upgradeRejected: (status) => this.#failOpen(reasonForUpgradeStatus(status), "The speech provider refused the connection."),
          error: () => this.#onSocketError(),
          close: (code) => this.#onSocketClose(code),
        });
      } catch {
        // A synchronous constructor error (e.g. invalid URL) can contain the URL; not kept.
        this.#socketGone = true;
        this.#failOpen("network_error", "The speech provider connection could not be created.");
      }
    });
  }

  write(frame: ProviderAudioFrame): void {
    const socket = this.#socket;
    if (this.#phase !== "open" || socket === null) return;
    if (socket.bufferedAmount + frame.pcm.byteLength > this.#settings.maxBufferedBytes) {
      this.#fail("upstream_backpressure", "Audio could not be sent to the speech provider fast enough.");
      return;
    }
    // Copy so the caller's buffer is not retained by the send queue.
    if (this.#send(frame.pcm.slice())) this.#lastSentAt = this.#settings.scheduler.now();
  }

  close(): Promise<void> {
    if (this.#closing !== null) return this.#closing;
    this.#closing = new Promise((resolve) => {
      this.#resolveClosed = resolve;
    });
    this.#cancelKeepAlive?.();
    this.#cancelKeepAlive = null;
    if (this.#phase === "open" && !this.#socketGone) {
      this.#phase = "closing";
      if (this.#send(CLOSE_STREAM_MESSAGE)) {
        // Wait for the server's flush and close, but never longer than the bound.
        this.#cancelFlush = this.#settings.scheduler.setTimeout(() => this.#finishClose(), this.#settings.closeFlushTimeoutMs);
        return this.#closing;
      }
    }
    this.#finishClose();
    return this.#closing;
  }

  // ---- Socket events ---------------------------------------------------------------------

  #onOpen(): void {
    if (this.#phase !== "connecting") return;
    this.#phase = "open";
    this.#lastSentAt = this.#settings.scheduler.now();
    this.#armKeepAlive();
    this.#settleOpen?.(null);
  }

  #onMessage(text: string): void {
    // Results flushed after CloseStream are not delivered: the gateway has already ended the stream.
    if (this.#phase !== "open") return;
    const message = parseDeepgramMessage(text);
    switch (message.kind) {
      case "results": {
        const range = { startSeconds: message.startSeconds, endSeconds: message.endSeconds };
        if (!message.isFinal) {
          if (message.transcript === "") return;
          this.#interimShown = true;
          this.#emit({ type: "interim", text: message.transcript, range });
          return;
        }
        const retracts = this.#interimShown;
        this.#interimShown = false;
        if (message.transcript === "" && !retracts) return;
        this.#emit({ type: "final", text: message.transcript, range });
        return;
      }
      case "error":
        this.#fail("provider_error_message", "The speech provider reported an error.");
        return;
      case "malformed":
        this.#fail("malformed_message", "The speech provider sent an invalid message.");
        return;
      case "metadata":
      case "utterance_end":
      case "speech_started":
      case "unknown":
        return;
    }
  }

  #onSocketError(): void {
    if (this.#phase === "connecting") {
      this.#failOpen("network_error", "The speech provider could not be reached.");
      return;
    }
    if (this.#phase === "open") this.#fail("network_error", "The speech provider connection failed.");
    else if (this.#phase === "closing") this.#finishClose();
  }

  #onSocketClose(code: number): void {
    this.#socketGone = true;
    switch (this.#phase) {
      case "connecting":
        this.#failOpen("network_error", "The speech provider closed the connection while opening.");
        return;
      case "open":
        this.#cancelKeepAlive?.();
        this.#cancelKeepAlive = null;
        if (code === 1000) {
          this.#phase = "provider_ended";
          this.#emit({ type: "closed" });
        } else {
          this.#fail("abnormal_close", "The speech provider closed the stream unexpectedly.");
        }
        return;
      case "closing":
        this.#finishClose();
        return;
      case "provider_ended":
      case "closed":
        return;
    }
  }

  // ---- Timers ----------------------------------------------------------------------------

  #armKeepAlive(): void {
    const { scheduler, keepAliveMs } = this.#settings;
    this.#cancelKeepAlive = scheduler.setTimeout(() => {
      this.#cancelKeepAlive = null;
      if (this.#phase !== "open") return;
      if (scheduler.now() - this.#lastSentAt >= keepAliveMs && this.#send(KEEP_ALIVE_MESSAGE)) {
        this.#lastSentAt = scheduler.now();
      }
      if (this.#phase === "open") this.#armKeepAlive();
    }, keepAliveMs);
  }

  // ---- Terminal paths --------------------------------------------------------------------

  #send(data: string | Uint8Array): boolean {
    const socket = this.#socket;
    if (socket === null || this.#socketGone) return false;
    try {
      socket.send(data);
      return true;
    } catch {
      if (this.#phase === "open") this.#fail("network_error", "Sending to the speech provider failed.");
      return false;
    }
  }

  #failOpen(reason: ProviderFailureReason, message: string): void {
    if (this.#phase !== "connecting") return;
    this.#phase = "provider_ended";
    this.#releaseSocket();
    this.#settleOpen?.(new ProviderUnavailableError(reason, message));
  }

  /** Reports one provider-side failure and tears the socket down. */
  #fail(reason: ProviderFailureReason, message: string): void {
    if (this.#phase !== "open") return;
    this.#phase = "provider_ended";
    this.#cancelKeepAlive?.();
    this.#cancelKeepAlive = null;
    this.#releaseSocket();
    this.#emit({ type: "error", kind: "failed", reason, message });
  }

  #finishClose(): void {
    this.#cancelFlush?.();
    this.#cancelFlush = null;
    this.#cancelKeepAlive?.();
    this.#cancelKeepAlive = null;
    if (this.#phase !== "provider_ended") this.#phase = "closed";
    this.#releaseSocket();
    this.#resolveClosed();
  }

  /** Terminates the socket unless the server already closed it. At most once. */
  #releaseSocket(): void {
    if (this.#socketGone) return;
    this.#socketGone = true;
    try {
      this.#socket?.terminate();
    } catch {
      // Teardown of an already-broken socket; nothing further to release.
    }
  }

  /** Delivers on a microtask so the gateway is never re-entered from inside `write`. */
  #emit(event: SpeechProviderEvent): void {
    queueMicrotask(() => {
      if (this.#closing !== null) return;
      this.#listener(event);
    });
  }
}
