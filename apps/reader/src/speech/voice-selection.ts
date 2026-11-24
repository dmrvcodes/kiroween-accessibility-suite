/**
 * Voice resolution (R-5, R-10), pure. The saved voice is a preference hint resolved against the
 * engine's current voice list whenever the list changes.
 *
 * 1. The saved voice, matched by `voiceURI` (then by name and language), is used even when it is a
 *    network voice, because the user chose it explicitly.
 * 2. If it is missing, a compatible on-device voice is chosen: same language tag, then same primary
 *    language (of the saved voice, then of the document); the engine default wins ties. The user
 *    is told about the fallback.
 * 3. Without a saved voice, an on-device voice for the document language is chosen the same way.
 * 4. A network voice is never chosen automatically. Without a compatible on-device voice, the user
 *    must choose a voice (`needs-choice`).
 */
import type { SpeechVoice } from "./speech-port";

/** The persisted voice hint. */
export interface VoicePreference {
  readonly voiceURI: string;
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

export type VoiceResolution =
  | { readonly kind: "preferred"; readonly voice: SpeechVoice }
  | { readonly kind: "fallback"; readonly voice: SpeechVoice; readonly missing: VoicePreference }
  | { readonly kind: "automatic"; readonly voice: SpeechVoice }
  /** Voices exist but none is a compatible on-device voice; `missing` is the unavailable saved voice. */
  | { readonly kind: "needs-choice"; readonly missing: VoicePreference | null }
  /** The engine reports no voices (yet). */
  | { readonly kind: "none"; readonly missing: VoicePreference | null };

export function voicePreferenceOf(voice: SpeechVoice): VoicePreference {
  return Object.freeze({ voiceURI: voice.voiceURI, name: voice.name, lang: voice.lang, localService: voice.localService });
}

function languageTag(lang: string): string {
  return lang.replaceAll("_", "-").toLowerCase();
}

function primaryLanguage(lang: string): string {
  return languageTag(lang).split("-")[0] ?? "";
}

/** The best on-device voice for `lang`, or `undefined`. */
export function compatibleLocalVoice(voices: readonly SpeechVoice[], lang: string): SpeechVoice | undefined {
  const local = voices.filter((voice) => voice.localService);
  const best = (candidates: readonly SpeechVoice[]): SpeechVoice | undefined => candidates.find((voice) => voice.isDefault) ?? candidates[0];
  return (
    best(local.filter((voice) => languageTag(voice.lang) === languageTag(lang))) ??
    best(local.filter((voice) => primaryLanguage(voice.lang) === primaryLanguage(lang)))
  );
}

export function resolveVoice(voices: readonly SpeechVoice[], preference: VoicePreference | null, documentLang: string): VoiceResolution {
  if (preference !== null) {
    const saved =
      voices.find((voice) => voice.voiceURI === preference.voiceURI) ??
      voices.find((voice) => voice.name === preference.name && languageTag(voice.lang) === languageTag(preference.lang));
    if (saved !== undefined) return { kind: "preferred", voice: saved };
  }
  if (voices.length === 0) return { kind: "none", missing: preference };
  if (preference !== null) {
    const fallback = compatibleLocalVoice(voices, preference.lang) ?? compatibleLocalVoice(voices, documentLang);
    return fallback === undefined ? { kind: "needs-choice", missing: preference } : { kind: "fallback", voice: fallback, missing: preference };
  }
  const automatic = compatibleLocalVoice(voices, documentLang);
  return automatic === undefined ? { kind: "needs-choice", missing: null } : { kind: "automatic", voice: automatic };
}

export function resolvedVoice(resolution: VoiceResolution): SpeechVoice | null {
  return resolution.kind === "preferred" || resolution.kind === "fallback" || resolution.kind === "automatic" ? resolution.voice : null;
}
