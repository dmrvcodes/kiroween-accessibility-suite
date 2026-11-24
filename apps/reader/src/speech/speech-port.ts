/**
 * Port between Reader's speech controller and the browser speech engine (R-5, R-10). The Web
 * Speech adapter implements it over `window.speechSynthesis`; tests inject a fake.
 *
 * The port is deliberately small: speak one utterance with explicit callbacks, or cancel. Pause
 * and resume are implemented by the controller (see `speech-controller.ts`), not by the engine.
 */

/** A voice as reported by the engine. `localService` is false for network (online) voices. */
export interface SpeechVoice {
  readonly voiceURI: string;
  readonly name: string;
  /** BCP 47 language tag, for example `en-US`. */
  readonly lang: string;
  readonly localService: boolean;
  readonly isDefault: boolean;
}

export interface UtteranceRequest {
  readonly text: string;
  /** The voice to use. Reader never speaks without an explicitly resolved voice. */
  readonly voiceURI: string;
  readonly lang: string;
  /** 0.5–2 (see `speechRateRange`). */
  readonly rate: number;
}

export interface UtteranceHandlers {
  /** The utterance finished. Engines also call this after `cancel()`. */
  readonly onEnd: () => void;
  /**
   * The utterance failed with an engine error code (`SpeechSynthesisErrorEvent.error`, for example
   * `interrupted`, `canceled`, `synthesis-failed`, `voice-unavailable`). Chrome reports
   * `interrupted`/`canceled` for utterances removed by `cancel()`.
   */
  readonly onError: (code: string) => void;
}

export interface SpeechSynthesisPort {
  getVoices(): readonly SpeechVoice[];
  /** Voices load asynchronously (`voiceschanged`). Returns an unsubscribe function. */
  onVoicesChanged(listener: () => void): () => void;
  /** Queues one utterance. Handlers may be called synchronously or later, also after `cancel()`. */
  speak(request: UtteranceRequest, handlers: UtteranceHandlers): void;
  /** Removes every queued and speaking utterance. */
  cancel(): void;
}

/** Speech rate limits; 1 is the engine's normal speed. */
export const speechRateRange = { min: 0.5, max: 2 } as const;
export const DEFAULT_SPEECH_RATE = 1;
