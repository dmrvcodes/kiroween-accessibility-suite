// In-memory speech engine implementing the real `SpeechSynthesisPort` contract. Like Chrome, it
// reports `error: interrupted` synchronously for every utterance removed by `cancel()`, and lets a
// test fire late callbacks on any utterance, including cancelled ones.
import type { SpeechSynthesisPort, SpeechVoice, UtteranceHandlers, UtteranceRequest } from "../../src/speech/speech-port";

export type FakeUtteranceState = "speaking" | "ended" | "cancelled" | "failed";

export class FakeUtterance {
  state: FakeUtteranceState = "speaking";
  readonly request: UtteranceRequest;
  readonly handlers: UtteranceHandlers;
  constructor(request: UtteranceRequest, handlers: UtteranceHandlers) {
    this.request = request;
    this.handlers = handlers;
  }
  /** Fires `end` (also allowed on an old utterance, to simulate a stale engine callback). */
  end(): void {
    if (this.state === "speaking") this.state = "ended";
    this.handlers.onEnd();
  }
  fail(code: string): void {
    if (this.state === "speaking") this.state = "failed";
    this.handlers.onError(code);
  }
}

export class FakeSpeechPort implements SpeechSynthesisPort {
  readonly utterances: FakeUtterance[] = [];
  cancelCount = 0;
  #voices: readonly SpeechVoice[];
  readonly #listeners = new Set<() => void>();

  constructor(voices: readonly SpeechVoice[] = [LOCAL_EN]) {
    this.#voices = voices;
  }

  getVoices(): readonly SpeechVoice[] {
    return this.#voices;
  }

  onVoicesChanged(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Simulates `voiceschanged`. */
  setVoices(voices: readonly SpeechVoice[]): void {
    this.#voices = voices;
    for (const listener of this.#listeners) listener();
  }

  get listenerCount(): number {
    return this.#listeners.size;
  }

  speak(request: UtteranceRequest, handlers: UtteranceHandlers): void {
    this.utterances.push(new FakeUtterance(request, handlers));
  }

  cancel(): void {
    this.cancelCount += 1;
    for (const utterance of this.utterances) {
      if (utterance.state !== "speaking") continue;
      utterance.state = "cancelled";
      utterance.handlers.onError("interrupted");
    }
  }

  /** The utterance the engine is speaking now, if any. */
  get current(): FakeUtterance | undefined {
    return this.utterances.filter((utterance) => utterance.state === "speaking").at(-1);
  }

  get spoken(): string[] {
    return this.utterances.map((utterance) => utterance.request.text);
  }

  /** Ends the current utterance; throws when nothing is speaking. */
  finishCurrent(): void {
    const current = this.current;
    if (current === undefined) throw new Error("Nothing is speaking.");
    current.end();
  }
}

export function voice(overrides: Partial<SpeechVoice> & Pick<SpeechVoice, "voiceURI">): SpeechVoice {
  return { name: overrides.voiceURI, lang: "en-US", localService: true, isDefault: false, ...overrides };
}

export const LOCAL_EN = voice({ voiceURI: "local-en-us", name: "Local English", lang: "en-US", isDefault: true });
export const LOCAL_EN_GB = voice({ voiceURI: "local-en-gb", name: "Local British", lang: "en-GB" });
export const LOCAL_FR = voice({ voiceURI: "local-fr", name: "Local French", lang: "fr-FR" });
export const NETWORK_EN = voice({ voiceURI: "network-en", name: "Network English", lang: "en-US", localService: false });
