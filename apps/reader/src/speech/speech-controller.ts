/**
 * Speech lifecycle controller (R-5). Owns at most one utterance and a small state machine:
 *
 * ```text
 * idle --play--> speaking --pause--> paused --resume/play--> speaking
 * speaking --end of last chunk of last block--> ended
 * speaking --engine error--> error
 * any --stop--> idle (active block kept)      any --load (document change)--> idle (no block)
 * ```
 *
 * - Every utterance gets a generation number. Callbacks from an older generation (Chrome fires
 *   `end` or `error: interrupted|canceled` after `cancel()`, sometimes synchronously) are ignored,
 *   so they never advance or change state.
 * - Pause cancels the utterance and Resume speaks the current chunk again. `speechSynthesis.pause()`
 *   is unreliable in Chrome (ignored by some voices, network voices stop after ~15 s paused), so it
 *   is not used. Resume therefore restarts at the start of the current sentence chunk.
 * - Next/previous/table-of-contents/search moves go through `moveTo`: while speaking, speech
 *   restarts at that block; while paused, Resume starts there.
 * - Changing voice or rate while speaking restarts the current chunk so the change is heard at once.
 *
 * The controller holds no DOM or React state; the Reader page renders `SpeechSnapshot`.
 */
import type { SpeechSynthesisPort, SpeechVoice } from "./speech-port";
import type { SpeakableBlock } from "./speakable-blocks";

export type SpeechStatus = "idle" | "speaking" | "paused" | "ended" | "error";

export type SpeechFailure =
  | { readonly kind: "no_voice" }
  | { readonly kind: "no_content" }
  /** `code` is the engine's `SpeechSynthesisErrorEvent.error`. */
  | { readonly kind: "engine_error"; readonly code: string };

export interface SpeechSnapshot {
  readonly status: SpeechStatus;
  /** The block being spoken, paused at, or last spoken; `null` before speech starts. */
  readonly blockId: string | null;
  /** Set only in the `error` state. */
  readonly failure: SpeechFailure | null;
}

export interface SpeechSettings {
  /** The resolved voice, or `null` when no voice may be used (no automatic network voice). */
  readonly voice: SpeechVoice | null;
  readonly rate: number;
  readonly lang: string;
}

export interface SpeechListener {
  readonly onChange: (snapshot: SpeechSnapshot) => void;
  /** Speech moved to a block by itself (start or advance), not because the page asked it to. */
  readonly onBlock: (blockId: string) => void;
}

export const INITIAL_SPEECH_SNAPSHOT: SpeechSnapshot = Object.freeze({ status: "idle", blockId: null, failure: null });

export class SpeechController {
  readonly #port: SpeechSynthesisPort;
  readonly #listener: SpeechListener;
  #settings: SpeechSettings;
  #blocks: readonly SpeakableBlock[] = [];
  #index = -1;
  #chunk = 0;
  #status: SpeechStatus = "idle";
  #failure: SpeechFailure | null = null;
  #generation = 0;
  #disposed = false;

  constructor(port: SpeechSynthesisPort, settings: SpeechSettings, listener: SpeechListener) {
    this.#port = port;
    this.#settings = settings;
    this.#listener = listener;
  }

  get snapshot(): SpeechSnapshot {
    return Object.freeze({ status: this.#status, blockId: this.#blocks[this.#index]?.blockId ?? null, failure: this.#failure });
  }

  /** Replaces the document (or clears it with `[]`). Cancels speech; nothing is spoken until Play. */
  load(blocks: readonly SpeakableBlock[]): void {
    if (this.#disposed) return;
    this.#cancel();
    this.#blocks = blocks;
    this.#index = -1;
    this.#chunk = 0;
    this.#set("idle", null);
  }

  /**
   * Starts speech at `startBlockId` (the reading position), or the first block when it is `null`
   * or not speakable. After the document ended, Play on the last block starts again from the top.
   * While paused, Play resumes; while speaking it does nothing.
   */
  play(startBlockId: string | null): void {
    if (this.#disposed || this.#status === "speaking") return;
    if (this.#status === "paused") {
      this.resume();
      return;
    }
    if (this.#blocks.length === 0) {
      this.#set("error", { kind: "no_content" });
      return;
    }
    if (this.#settings.voice === null) {
      this.#set("error", { kind: "no_voice" });
      return;
    }
    const requested = startBlockId === null ? -1 : this.#indexOf(startBlockId);
    const restart = this.#status === "ended" && requested === this.#index;
    this.#index = requested < 0 || restart ? 0 : requested;
    this.#chunk = 0;
    this.#startSpeaking(true);
  }

  pause(): void {
    if (this.#disposed || this.#status !== "speaking") return;
    this.#cancel();
    this.#set("paused", null);
  }

  resume(): void {
    if (this.#disposed || this.#status !== "paused") return;
    if (this.#settings.voice === null) {
      this.#set("error", { kind: "no_voice" });
      return;
    }
    this.#startSpeaking(false);
  }

  /** Cancels speech and returns to idle at the current block. */
  stop(): void {
    if (this.#disposed) return;
    this.#cancel();
    if (this.#status !== "idle") this.#set("idle", null);
  }

  /** The page moved the reading position. Unknown or unspeakable blocks are ignored. */
  moveTo(blockId: string): void {
    if (this.#disposed) return;
    const index = this.#indexOf(blockId);
    if (index < 0 || index === this.#index) return;
    this.#index = index;
    this.#chunk = 0;
    if (this.#status === "speaking") {
      this.#cancel();
      this.#startSpeaking(false);
    } else if (this.#status === "ended" || this.#status === "error") this.#set("idle", null);
    else this.#emit();
  }

  configure(settings: SpeechSettings): void {
    if (this.#disposed) return;
    const previous = this.#settings;
    this.#settings = settings;
    if (this.#status !== "speaking") return;
    if (settings.voice === null) {
      this.#cancel();
      this.#set("error", { kind: "no_voice" });
    } else if (settings.voice.voiceURI !== previous.voice?.voiceURI || settings.rate !== previous.rate || settings.lang !== previous.lang) {
      this.#cancel();
      this.#speakCurrent();
    }
  }

  /** Cancels speech and ignores every later call and callback (page close, unmount). */
  dispose(): void {
    if (this.#disposed) return;
    this.#cancel();
    this.#disposed = true;
  }

  #indexOf(blockId: string): number {
    return this.#blocks.findIndex((block) => block.blockId === blockId);
  }

  #startSpeaking(announceBlock: boolean): void {
    this.#set("speaking", null);
    const blockId = this.#blocks[this.#index]?.blockId;
    if (announceBlock && blockId !== undefined) this.#listener.onBlock(blockId);
    this.#speakCurrent();
  }

  #speakCurrent(): void {
    const block = this.#blocks[this.#index];
    const text = block?.chunks[this.#chunk];
    const voice = this.#settings.voice;
    if (text === undefined || voice === null) return;
    this.#generation += 1;
    const generation = this.#generation;
    this.#port.speak(
      { text, voiceURI: voice.voiceURI, lang: voice.lang || this.#settings.lang, rate: this.#settings.rate },
      {
        onEnd: () => {
          if (generation === this.#generation && !this.#disposed) this.#advance();
        },
        onError: (code) => {
          if (generation !== this.#generation || this.#disposed) return;
          // Retire this utterance so its own late `end` is ignored too.
          this.#generation += 1;
          this.#set("error", { kind: "engine_error", code });
        },
      },
    );
  }

  #advance(): void {
    const block = this.#blocks[this.#index];
    if (block !== undefined && this.#chunk + 1 < block.chunks.length) {
      this.#chunk += 1;
      this.#speakCurrent();
      return;
    }
    if (this.#index + 1 < this.#blocks.length) {
      this.#index += 1;
      this.#chunk = 0;
      this.#emit();
      const next = this.#blocks[this.#index];
      if (next !== undefined) this.#listener.onBlock(next.blockId);
      this.#speakCurrent();
      return;
    }
    this.#generation += 1;
    this.#set("ended", null);
  }

  #cancel(): void {
    // Bump first: callbacks fired synchronously by cancel() already belong to an old generation.
    this.#generation += 1;
    if (this.#status === "speaking") this.#port.cancel();
  }

  #set(status: SpeechStatus, failure: SpeechFailure | null): void {
    this.#status = status;
    this.#failure = failure;
    this.#emit();
  }

  #emit(): void {
    if (!this.#disposed) this.#listener.onChange(this.snapshot);
  }
}
