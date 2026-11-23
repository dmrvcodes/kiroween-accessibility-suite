/**
 * Speech provider port (C-3, C-4, C-5, C-12). Provider SDK types stay behind adapters that
 * implement this interface; nothing here reaches the extension protocol.
 *
 * Times are seconds of audio *as received by the provider* (the concatenation of written
 * frames). The stream session maps them back to capture time, which can contain gaps.
 */

export interface SpeechProviderStreamConfig {
  readonly encoding: "pcm_s16le";
  readonly sampleRateHz: number;
  readonly channels: 1;
  readonly language: "en";
}

export interface ProviderAudioFrame {
  /** PCM16LE mono samples. The adapter must not retain or log this buffer after `write` returns. */
  readonly pcm: Uint8Array;
  readonly sampleCount: number;
}

export interface ProviderTimeRange {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/**
 * Why a provider could not open or failed. Safe for local diagnostics (logged as a code);
 * never sent to the client verbatim and never carries provider payloads or credentials.
 */
export type ProviderFailureReason =
  /** Upgrade refused with 401/403: the gateway's provider credential is wrong or revoked. */
  | "auth_rejected"
  /** Upgrade refused with 402: the provider account has no remaining balance. */
  | "payment_required"
  /** Upgrade refused with 429: provider rate or concurrency limit. */
  | "rate_limited"
  /** Upgrade refused with 5xx. */
  | "provider_server_error"
  /** Upgrade refused with another status (e.g. 400 for rejected parameters). */
  | "request_rejected"
  | "network_error"
  | "open_timeout"
  /** The provider sent an explicit error message. */
  | "provider_error_message"
  /** The provider sent a message that failed validation. */
  | "malformed_message"
  /** The provider closed the stream with a non-normal close code. */
  | "abnormal_close"
  /** Audio could not be sent upstream fast enough. */
  | "upstream_backpressure"
  /** Failure injected by the fake provider. */
  | "injected";

/**
 * Normalized provider output. An `interim` revises the current utterance; a `final` ends it,
 * and the next result starts a new utterance. A `final` may have empty text when the provider
 * retracted the words of a previously shown interim.
 */
export type SpeechProviderEvent =
  | { readonly type: "interim"; readonly text: string; readonly range: ProviderTimeRange }
  | { readonly type: "final"; readonly text: string; readonly range: ProviderTimeRange }
  | {
      readonly type: "error";
      /** `unavailable`: the provider could not be reached or refused service; `failed`: it broke mid-stream. */
      readonly kind: "unavailable" | "failed";
      readonly reason: ProviderFailureReason;
      /** Safe diagnostic only: no credentials, provider payloads or transcript text. */
      readonly message: string;
    }
  /** The provider ended the stream on its own (not in response to `close`). */
  | { readonly type: "closed" };

export type SpeechProviderListener = (event: SpeechProviderEvent) => void;

export interface SpeechProviderSession {
  /** Sends one frame upstream. Failures are reported as an `error` event, not thrown. */
  write(frame: ProviderAudioFrame): void;
  /** Ends the upstream stream and releases provider resources. Called exactly once by the gateway. */
  close(): Promise<void>;
}

/** Format check run during negotiation, before any credential, slot or provider connection is used. */
export type ProviderFormatSupport =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "unsupported_encoding" | "unsupported_sample_rate"; readonly message: string };

export interface SpeechProvider {
  readonly name: string;
  /** Whether this provider accepts the negotiated audio format. Pure; never connects. */
  supports(config: SpeechProviderStreamConfig): ProviderFormatSupport;
  /**
   * Opens one upstream stream. Rejects with `ProviderUnavailableError` when the provider
   * cannot be reached. After the returned session is closed, no more events are delivered.
   */
  open(config: SpeechProviderStreamConfig, listener: SpeechProviderListener): Promise<SpeechProviderSession>;
}

export class ProviderUnavailableError extends Error {
  override readonly name = "ProviderUnavailableError";
  readonly reason: ProviderFailureReason;

  constructor(reason: ProviderFailureReason, message: string) {
    super(message);
    this.reason = reason;
  }
}
