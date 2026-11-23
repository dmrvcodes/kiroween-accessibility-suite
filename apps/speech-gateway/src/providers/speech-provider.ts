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
 * Normalized provider output. An `interim` revises the current utterance; a `final` ends it,
 * and the next result starts a new utterance.
 */
export type SpeechProviderEvent =
  | { readonly type: "interim"; readonly text: string; readonly range: ProviderTimeRange }
  | { readonly type: "final"; readonly text: string; readonly range: ProviderTimeRange }
  | {
      readonly type: "error";
      /** `unavailable`: the provider could not be reached or refused service; `failed`: it broke mid-stream. */
      readonly kind: "unavailable" | "failed";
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

export interface SpeechProvider {
  readonly name: string;
  /**
   * Opens one upstream stream. Rejects with `ProviderUnavailableError` when the provider
   * cannot be reached. After the returned session is closed, no more events are delivered.
   */
  open(config: SpeechProviderStreamConfig, listener: SpeechProviderListener): Promise<SpeechProviderSession>;
}

export class ProviderUnavailableError extends Error {
  override readonly name = "ProviderUnavailableError";
}
