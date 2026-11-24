/**
 * Reader preference state (R-6): restores the last valid profile, applies changes immediately to
 * the page and persists them through the `ReaderPreferenceStore` port.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { updatePreferences, type PreferencesPatch, type PreferencesResult, type AccessibilityPreferences } from "@accessibility/core";
import { preferencesToStyle } from "@accessibility/ui";
import { reportError } from "../diagnostics";
import {
  defaultReaderPreferences,
  validateContentWidth,
  validateSpeechPreferences,
  type ContentWidthResult,
  type ReaderPreferences,
  type ReaderPreferenceStore,
  type SpeechPreferences,
} from "./reader-preferences";

export const LOAD_FAILED_MESSAGE = "Your saved reading preferences could not be read. Reader is using the default preferences.";
export const SAVE_FAILED_MESSAGE = "Your preference change is applied but could not be saved. It will reset when Reader closes.";

export interface ReaderPreferencesState {
  readonly preferences: ReaderPreferences;
  /** Increments when a stored profile replaces the defaults; key form drafts on it. */
  readonly revision: number;
  /** Load or save failure text for the alert region, or `null`. */
  readonly storageMessage: string | null;
  changeVisual(patch: PreferencesPatch): PreferencesResult<AccessibilityPreferences>;
  changeContentWidth(value: number): ContentWidthResult;
  /** Applies and persists a speech rate or voice change; returns false for an invalid value. */
  changeSpeech(patch: Partial<SpeechPreferences>): boolean;
}

export function useReaderPreferences(store: ReaderPreferenceStore): ReaderPreferencesState {
  const [preferences, setPreferences] = useState<ReaderPreferences>(defaultReaderPreferences);
  const [revision, setRevision] = useState(0);
  const [storageMessage, setStorageMessage] = useState<string | null>(null);
  // Latest value for synchronous validation of consecutive changes, and whether the user changed
  // something before the stored profile arrived (then the user's choice wins).
  const current = useRef(preferences);
  const touched = useRef(false);

  useEffect(() => {
    let active = true;
    store.load().then(
      (loaded) => {
        if (!active) return;
        if (loaded.issues.length > 0) setStorageMessage(LOAD_FAILED_MESSAGE);
        if (touched.current) return;
        current.current = loaded.preferences;
        setPreferences(loaded.preferences);
        setRevision((value) => value + 1);
      },
      (error: unknown) => {
        reportError("preferences.load", error);
        if (active) setStorageMessage(LOAD_FAILED_MESSAGE);
      },
    );
    return () => {
      active = false;
    };
  }, [store]);

  const commit = useCallback((next: ReaderPreferences, save: () => Promise<{ readonly ok: boolean }>) => {
    touched.current = true;
    current.current = next;
    setPreferences(next);
    save().then(
      (outcome) => setStorageMessage((message) => (outcome.ok ? (message === SAVE_FAILED_MESSAGE ? null : message) : SAVE_FAILED_MESSAGE)),
      (error: unknown) => {
        reportError("preferences.save", error);
        setStorageMessage(SAVE_FAILED_MESSAGE);
      },
    );
  }, []);

  const changeVisual = useCallback(
    (patch: PreferencesPatch) => {
      const result = updatePreferences(current.current.visual, patch);
      if (result.ok) commit({ ...current.current, visual: result.value }, () => store.saveVisual(result.value));
      return result;
    },
    [commit, store],
  );

  const changeContentWidth = useCallback(
    (value: number) => {
      const result = validateContentWidth(value);
      if (result.ok) commit({ ...current.current, contentWidth: result.value }, () => store.saveContentWidth(result.value));
      return result;
    },
    [commit, store],
  );

  const changeSpeech = useCallback(
    (patch: Partial<SpeechPreferences>) => {
      const speech = { ...current.current.speech, ...patch };
      if (!validateSpeechPreferences(speech)) return false;
      commit({ ...current.current, speech }, () => store.saveSpeech(speech));
      return true;
    },
    [commit, store],
  );
  useApplyPreferences(preferences);
  return { preferences, revision, storageMessage, changeVisual, changeContentWidth, changeSpeech };
}

/** Writes the profile to the root element so tokens.css and Reader styles apply page-wide. */
function useApplyPreferences(preferences: ReaderPreferences): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const { style, attributes } = preferencesToStyle(preferences.visual);
    const properties: [string, string][] = [...Object.entries(style).map(([name, value]): [string, string] => [name, String(value)]), ["--reader-content-width", `${preferences.contentWidth}ch`]];
    for (const [name, value] of Object.entries(attributes)) root.setAttribute(name, value);
    for (const [name, value] of properties) root.style.setProperty(name, value);
    return () => {
      for (const name of Object.keys(attributes)) root.removeAttribute(name);
      for (const [name] of properties) root.style.removeProperty(name);
    };
  }, [preferences]);
}
