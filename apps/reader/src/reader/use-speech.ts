/**
 * Connects the speech controller to the Reader page (R-5, R-9, R-10).
 *
 * - Speech starts only from a user action (`play`); opening or changing a document never speaks.
 * - The controller is loaded with the current document's blocks; a document change cancels speech.
 * - Speech is cancelled on `pagehide` (tab close, reload, navigation, back/forward cache) and on
 *   unmount. Hidden tabs keep speaking: listening in the background is a normal use, so
 *   `visibilitychange` is not used.
 * - State changes caused by the user are announced by the caller-provided `announce`; automatic
 *   ones (end of document) are announced here. Advancing to the next block is not announced.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AccessibleDocument } from "@accessibility/core";
import { INITIAL_SPEECH_SNAPSHOT, SpeechController, type SpeechSettings, type SpeechSnapshot } from "../speech/speech-controller";
import type { SpeechSynthesisPort, SpeechVoice } from "../speech/speech-port";
import { speakableBlocks } from "../speech/speakable-blocks";
import { resolvedVoice, resolveVoice, type VoiceResolution } from "../speech/voice-selection";
import type { SpeechPreferences } from "./reader-preferences";

/** Reader's interface and speech are English first (MVP); the document model has no language yet. */
export const SPEECH_LANGUAGE = "en";

export const SPEECH_MESSAGES = {
  playing: "Reading aloud.",
  paused: "Paused.",
  resumed: "Resumed.",
  stopped: "Stopped.",
  ended: "Finished reading the document.",
} as const;

export function fallbackMessage(missingName: string, voiceName: string): string {
  return `Your saved voice “${missingName}” is not available. Reading with “${voiceName}”, an on-device voice, instead.`;
}

export interface SpeechApi {
  /** False when the browser has no speech synthesis. */
  readonly available: boolean;
  readonly snapshot: SpeechSnapshot;
  readonly voices: readonly SpeechVoice[];
  readonly resolution: VoiceResolution;
  play(startBlockId: string | null): void;
  pause(): void;
  resume(): void;
  stop(): void;
  /** The user moved the reading position; speech follows when speaking or paused. */
  follow(blockId: string): void;
}

export interface UseSpeechOptions {
  readonly port: SpeechSynthesisPort | null;
  readonly document: AccessibleDocument | null;
  readonly preferences: SpeechPreferences;
  /** Speech moved to a block by itself: highlight it without moving focus. */
  readonly onBlock: (blockId: string) => void;
  readonly announce: (message: string) => void;
}

export function useSpeech({ port, document: doc, preferences, onBlock, announce }: UseSpeechOptions): SpeechApi {
  const [snapshot, setSnapshot] = useState<SpeechSnapshot>(INITIAL_SPEECH_SNAPSHOT);
  const [voices, setVoices] = useState<readonly SpeechVoice[]>(() => port?.getVoices() ?? []);
  const resolution = useMemo(() => resolveVoice(voices, preferences.voice, SPEECH_LANGUAGE), [voices, preferences.voice]);
  const voice = resolvedVoice(resolution);
  const settings: SpeechSettings = useMemo(() => ({ voice, rate: preferences.rate, lang: SPEECH_LANGUAGE }), [voice, preferences.rate]);
  const controller = useRef<SpeechController | null>(null);
  // Latest values for callbacks owned by the long-lived controller.
  const latest = useRef({ onBlock, announce, settings });
  latest.current = { onBlock, announce, settings };

  useEffect(() => {
    if (port === null) return undefined;
    let previous: SpeechSnapshot = INITIAL_SPEECH_SNAPSHOT;
    const created = new SpeechController(port, latest.current.settings, {
      onChange: (next) => {
        if (next.status === "ended" && previous.status !== "ended") latest.current.announce(SPEECH_MESSAGES.ended);
        previous = next;
        setSnapshot(next);
      },
      onBlock: (blockId) => latest.current.onBlock(blockId),
    });
    controller.current = created;
    setVoices(port.getVoices());
    const unsubscribe = port.onVoicesChanged(() => setVoices(port.getVoices()));
    const onPageHide = (): void => created.stop();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      unsubscribe();
      created.dispose();
      if (controller.current === created) controller.current = null;
      setSnapshot(INITIAL_SPEECH_SNAPSHOT);
    };
  }, [port]);

  // Declared after the controller effect so a re-created controller is loaded too.
  useEffect(() => {
    controller.current?.load(doc === null ? [] : speakableBlocks(doc));
  }, [doc, port]);

  useEffect(() => {
    controller.current?.configure(settings);
  }, [settings]);

  // R-5: tell the user once per fallback (the description under Voice keeps saying it).
  const fallbackKey = resolution.kind === "fallback" ? `${resolution.missing.voiceURI}\n${resolution.voice.voiceURI}` : null;
  useEffect(() => {
    if (resolution.kind === "fallback") latest.current.announce(fallbackMessage(resolution.missing.name, resolution.voice.name));
    // Keyed on the fallback pair only, so a re-render does not repeat the announcement.
  }, [fallbackKey]);

  const run = useCallback((action: (current: SpeechController) => void, message: string | null): void => {
    const current = controller.current;
    if (current === null) return;
    const before = current.snapshot.status;
    action(current);
    const after = current.snapshot.status;
    if (message !== null && after !== before && after !== "error") latest.current.announce(message);
  }, []);

  return {
    available: port !== null,
    snapshot,
    voices,
    resolution,
    play: (startBlockId) => run((current) => current.play(startBlockId), snapshot.status === "paused" ? SPEECH_MESSAGES.resumed : SPEECH_MESSAGES.playing),
    pause: () => run((current) => current.pause(), SPEECH_MESSAGES.paused),
    resume: () => run((current) => current.resume(), SPEECH_MESSAGES.resumed),
    stop: () => run((current) => current.stop(), SPEECH_MESSAGES.stopped),
    follow: (blockId) => run((current) => current.moveTo(blockId), null),
  };
}
