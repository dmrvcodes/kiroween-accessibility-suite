/**
 * `SpeechSynthesisPort` over the Web Speech API (`window.speechSynthesis`). Speech runs in the
 * browser's speech engine; Reader itself sends nothing over the network (R-10). Network voices
 * (`localService === false`) are only used after the user explicitly chooses one.
 */
import type { SpeechSynthesisPort, SpeechVoice, UtteranceHandlers, UtteranceRequest } from "./speech-port";

export interface WebSpeechGlobals {
  readonly speechSynthesis: SpeechSynthesis;
  readonly SpeechSynthesisUtterance: typeof SpeechSynthesisUtterance;
}

function toVoice(voice: SpeechSynthesisVoice): SpeechVoice {
  return Object.freeze({ voiceURI: voice.voiceURI, name: voice.name, lang: voice.lang, localService: voice.localService, isDefault: voice.default });
}

/** Returns `null` when the browser has no speech synthesis. */
export function createWebSpeechPort(globals: Partial<WebSpeechGlobals>): SpeechSynthesisPort | null {
  const synth = globals.speechSynthesis;
  const Utterance = globals.SpeechSynthesisUtterance;
  if (synth === undefined || Utterance === undefined) return null;
  // Chrome can garbage-collect an utterance that nothing references and then never fire `end`.
  let current: SpeechSynthesisUtterance | null = null;
  return {
    getVoices: () => synth.getVoices().map(toVoice),
    onVoicesChanged(listener) {
      synth.addEventListener("voiceschanged", listener);
      return () => synth.removeEventListener("voiceschanged", listener);
    },
    speak(request: UtteranceRequest, handlers: UtteranceHandlers) {
      const voice = synth.getVoices().find((candidate) => candidate.voiceURI === request.voiceURI);
      if (voice === undefined) {
        handlers.onError("voice-unavailable");
        return;
      }
      const utterance = new Utterance(request.text);
      utterance.voice = voice;
      utterance.lang = request.lang;
      utterance.rate = request.rate;
      utterance.onend = () => {
        if (current === utterance) current = null;
        handlers.onEnd();
      };
      utterance.onerror = (event) => {
        if (current === utterance) current = null;
        handlers.onError(event.error);
      };
      current = utterance;
      // A paused engine (paused by another page of this profile) would queue silently.
      if (synth.paused) synth.resume();
      synth.speak(utterance);
    },
    cancel() {
      current = null;
      synth.cancel();
    },
  };
}
