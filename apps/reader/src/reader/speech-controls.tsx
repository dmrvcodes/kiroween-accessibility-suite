/**
 * Read-aloud controls (R-5, R-6, R-9, R-10). Native buttons and selects with stable names:
 * Play, Pause, Resume and Stop are always rendered in that order; a control that does not apply
 * keeps focus with `aria-disabled="true"` and explains why on activation (same pattern as block
 * navigation). Previous/next during speech are the "Previous block"/"Next block" controls, which
 * move the shared reading position that speech follows.
 *
 * Voices are listed with whether they run on this device. Reader never picks a network voice by
 * itself; choosing one is explicit and its description warns that the text is sent to an online
 * speech service.
 */
import type { ReactElement, ReactNode } from "react";
import { buttonClassName, SelectField, type SelectOption } from "@accessibility/ui";
import type { SpeechFailure, SpeechSnapshot } from "../speech/speech-controller";
import type { SpeechVoice } from "../speech/speech-port";
import { resolvedVoice, voicePreferenceOf, type VoiceResolution } from "../speech/voice-selection";
import type { SpeechPreferences } from "./reader-preferences";
import type { ReadingPosition } from "./reading-position";
import { fallbackMessage, type SpeechApi } from "./use-speech";

export const SPEECH_RATES: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function rateLabel(rate: number): string {
  return rate === 1 ? "1× (normal)" : `${rate}×`;
}

export function voiceLabel(voice: SpeechVoice): string {
  const source = voice.localService ? "on this device" : voice.voiceURI.startsWith("kiroween:cloud:") ? "Deepgram cloud voice" : "network voice";
  return `${voice.name} (${voice.lang}, ${source})`;
}

export function speechFailureText(failure: SpeechFailure): string {
  switch (failure.kind) {
    case "no_voice":
      return "Reading aloud needs a voice. No on-device voice for this language is available; choose a voice under Voice. Network voices send the text being read to an online speech service.";
    case "no_content":
      return "This document has no text to read aloud.";
    case "engine_error":
      return failure.code === "interrupted" || failure.code === "canceled"
        ? "Reading aloud was interrupted by the browser. Press Play to continue."
        : `Reading aloud stopped because the browser's speech engine reported an error (${failure.code}). Press Play to try again, or choose another voice.`;
  }
}

export function voiceDescription(resolution: VoiceResolution): string {
  switch (resolution.kind) {
    case "preferred":
    case "automatic":
      return resolution.voice.localService
        ? "This voice runs on this device."
        : resolution.voice.voiceURI.startsWith("kiroween:cloud:")
          ? "Cloud voice: each spoken text fragment goes through our gateway to Deepgram. Only select it if you want online processing."
          : "This is a network voice: the text being read is sent to an online speech service.";
    case "fallback":
      return fallbackMessage(resolution.missing.name, resolution.voice.name);
    case "needs-choice":
      return `${resolution.missing === null ? "" : `Your saved voice “${resolution.missing.name}” is not available. `}No on-device voice for this language is available. Choose a voice to read aloud; network voices send the text being read to an online speech service.`;
    case "none":
      return "No voices are available yet. Your browser may still be loading them.";
  }
}

function stateText(snapshot: SpeechSnapshot, position: ReadingPosition): string {
  const index = snapshot.blockId === null ? null : position.blockIds.indexOf(snapshot.blockId);
  const where = index === null || index < 0 ? "" : ` block ${index + 1} of ${position.blockIds.length}`;
  switch (snapshot.status) {
    case "idle":
      return snapshot.blockId === null ? "Not reading. Play starts at the current block." : `Stopped at${where}.`;
    case "speaking":
      return `Reading${where}.`;
    case "paused":
      return `Paused at${where}.`;
    case "ended":
      return "Finished reading the document.";
    case "error":
      return "Reading aloud stopped.";
  }
}

const STATE_ID = "reader-speech-state";

export interface SpeechControlsProps {
  readonly speech: SpeechApi;
  readonly position: ReadingPosition;
  readonly preferences: SpeechPreferences;
  readonly onChangePreferences: (patch: Partial<SpeechPreferences>) => boolean;
  /** Called with a polite status message (unavailable control, voice or speed changed). */
  readonly announce: (message: string) => void;
  /** Block navigation, shown inside the player next to the speech buttons. */
  readonly children?: ReactNode;
}

/** The player: one region "Read aloud" with the speech buttons, block navigation, state and settings. */

export function SpeechControls({ speech, position, preferences, onChangePreferences, announce, children }: SpeechControlsProps): ReactElement {
  if (!speech.available) {
    return (
      <section className="reader-speech reader-player" aria-labelledby="reader-speech-heading">
        <div className="reader-player__inner">
          <div className="reader-player__row">
            <h2 id="reader-speech-heading" className="reader-player__title">
              Read aloud
            </h2>
            <p className="reader-speech__state">Reading aloud is not available in this browser.</p>
            {children}
          </div>
        </div>
      </section>
    );
  }
  const { status } = speech.snapshot;
  const button = (label: string, available: boolean, onActivate: () => void, unavailableMessage: string, variant: "primary" | "secondary" = "secondary"): ReactElement => (
    <button
      type="button"
      className={buttonClassName(variant, { size: "sm" })}
      aria-disabled={available ? undefined : "true"}
      aria-describedby={available ? undefined : STATE_ID}
      onClick={() => (available ? onActivate() : announce(unavailableMessage))}
    >
      {label}
    </button>
  );
  const voice = resolvedVoice(speech.resolution);
  const voiceOptions: SelectOption[] = speech.voices.map((candidate) => ({ value: candidate.voiceURI, label: voiceLabel(candidate) }));
  if (voice === null) voiceOptions.unshift({ value: "", label: "Choose a voice" });
  const rates = SPEECH_RATES.includes(preferences.rate) ? SPEECH_RATES : [...SPEECH_RATES, preferences.rate].sort((a, b) => a - b);
  return (
    <section className="reader-speech reader-player" aria-labelledby="reader-speech-heading">
      <div className="reader-player__inner">
        <div className="reader-player__row">
          <h2 id="reader-speech-heading" className="reader-player__title">
            Read aloud
          </h2>
          <div className="reader-speech__buttons">
            {button("Play", status !== "speaking" && status !== "paused", () => speech.play(position.activeBlockId), status === "paused" ? "Speech is paused. Use Resume." : "Already reading.", "primary")}
            {button("Pause", status === "speaking", () => speech.pause(), "Speech is not playing.")}
            {button("Resume", status === "paused", () => speech.resume(), "Speech is not paused.", "primary")}
            {button("Stop", status === "speaking" || status === "paused", () => speech.stop(), "Speech is not playing.")}
          </div>
          {children}
          <p id={STATE_ID} className="reader-speech__state">
            {stateText(speech.snapshot, position)}
          </p>
        </div>
        <div className="reader-speech__settings">
          <SelectField
            label="Reading speed"
            options={rates.map((rate) => ({ value: String(rate), label: rateLabel(rate) }))}
            value={String(preferences.rate)}
            onChange={(event) => {
              const rate = Number(event.currentTarget.value);
              if (onChangePreferences({ rate })) announce(`Reading speed ${rateLabel(rate)}.`);
            }}
          />
          <SelectField
            label="Voice"
            description={voiceDescription(speech.resolution)}
            options={voiceOptions}
            value={voice?.voiceURI ?? ""}
            onChange={(event) => {
              const chosen = speech.voices.find((candidate) => candidate.voiceURI === event.currentTarget.value);
              if (chosen === undefined) return;
              if (onChangePreferences({ voice: voicePreferenceOf(chosen) })) {
                announce(`Voice changed to ${chosen.name}.${chosen.localService ? "" : chosen.voiceURI.startsWith("kiroween:cloud:") ? " Spoken text will go through our gateway to Deepgram." : " This network voice sends the text being read to an online speech service."}`);
              }
            }}
          />
        </div>
      </div>
    </section>
  );
}
