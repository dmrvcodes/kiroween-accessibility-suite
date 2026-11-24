/**
 * Reader presentation preferences (R-3, R-6).
 *
 * - The visual profile (font scale, line height, theme, reduced motion) is the shared core
 *   `AccessibilityPreferences`, persisted through the shared Dexie `PreferenceRepository` in
 *   Reader's own IndexedDB database (`kiroween-reader`).
 * - Content width is Reader-specific, so it is not part of the shared profile. It is stored as a
 *   small versioned JSON record in the Reader page's `localStorage` (extension origin, no
 *   permission needed) and validated with Zod on read.
 * - Speech rate and voice (R-5, R-6) are Reader-specific too and stored the same way under
 *   `kiroween-reader.speech` as `{version: 1, rate, voice}`. The voice is a hint
 *   (`VoicePreference`) resolved against the engine's voices on each session.
 *
 * Both stores sit behind `ReaderPreferenceStore`, so the UI never touches storage directly.
 */
import { copyPreferences, defaultPreferences, type AccessibilityPreferences } from "@accessibility/core";
import type { PreferenceRepository } from "@accessibility/browser";
import { z } from "zod";
import { reportError } from "../diagnostics";
import { DEFAULT_SPEECH_RATE, speechRateRange } from "../speech/speech-port";
import type { VoicePreference } from "../speech/voice-selection";

/** Maximum line length in characters (`ch`). 70 is close to WCAG 1.4.8's 80-character guidance. */
export const contentWidthRange = { min: 30, max: 90 } as const;
export const DEFAULT_CONTENT_WIDTH = 70;

const contentWidthSchema = z.number().int().min(contentWidthRange.min).max(contentWidthRange.max);
const layoutRecordSchema = z.object({ version: z.literal(1), contentWidth: contentWidthSchema }).strict();

export const LAYOUT_STORAGE_KEY = "kiroween-reader.layout";
export const SPEECH_STORAGE_KEY = "kiroween-reader.speech";

const speechRateSchema = z.number().finite().min(speechRateRange.min).max(speechRateRange.max);
const voicePreferenceSchema = z
  .object({ voiceURI: z.string().min(1).max(500), name: z.string().max(500), lang: z.string().max(100), localService: z.boolean() })
  .strict();
const speechPreferencesSchema = z.object({ rate: speechRateSchema, voice: voicePreferenceSchema.nullable() }).strict();
const speechRecordSchema = z.object({ version: z.literal(1), rate: speechRateSchema, voice: voicePreferenceSchema.nullable() }).strict();

export interface SpeechPreferences {
  /** 0.5–2, 1 is normal speed. */
  readonly rate: number;
  /** The voice the user chose, or `null` to let Reader pick an on-device voice. */
  readonly voice: VoicePreference | null;
}

export const defaultSpeechPreferences: SpeechPreferences = Object.freeze({ rate: DEFAULT_SPEECH_RATE, voice: null });

export interface ReaderPreferences {
  readonly visual: AccessibilityPreferences;
  readonly contentWidth: number;
  readonly speech: SpeechPreferences;
}

export const defaultReaderPreferences: ReaderPreferences = Object.freeze({
  visual: defaultPreferences,
  contentWidth: DEFAULT_CONTENT_WIDTH,
  speech: defaultSpeechPreferences,
});

export function validateSpeechPreferences(value: unknown): value is SpeechPreferences {
  return speechPreferencesSchema.safeParse(value).success;
}

export type ContentWidthResult = { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string };

export function validateContentWidth(value: unknown): ContentWidthResult {
  const parsed = contentWidthSchema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: `Enter a whole number of characters from ${contentWidthRange.min} to ${contentWidthRange.max}.` };
}

/** The subset of the Web Storage API the layout store needs (`window.localStorage`). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type PreferenceLoadIssue = "visual_unreadable" | "layout_unreadable" | "speech_unreadable";

export interface LoadedReaderPreferences {
  /** The last valid profile; a part that could not be read falls back to its default. */
  readonly preferences: ReaderPreferences;
  readonly issues: readonly PreferenceLoadIssue[];
}

export type SaveOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: "invalid" | "storage_failed" };

export interface ReaderPreferenceStore {
  load(): Promise<LoadedReaderPreferences>;
  /** Persists a complete visual profile; the caller validates it with core `updatePreferences` first. */
  saveVisual(preferences: AccessibilityPreferences): Promise<SaveOutcome>;
  saveContentWidth(contentWidth: number): Promise<SaveOutcome>;
  saveSpeech(speech: SpeechPreferences): Promise<SaveOutcome>;
}

export interface ReaderPreferenceStoreDependencies {
  readonly preferences: PreferenceRepository;
  readonly layout: KeyValueStorage;
}

export function createReaderPreferenceStore({ preferences, layout }: ReaderPreferenceStoreDependencies): ReaderPreferenceStore {
  return {
    async load() {
      const issues: PreferenceLoadIssue[] = [];
      const stored = await preferences.get();
      let visual = copyPreferences(defaultPreferences);
      if (stored.ok) visual = stored.value;
      else {
        reportError("preferences.load", new Error(`${stored.error.kind}: ${stored.error.message}`));
        issues.push("visual_unreadable");
      }
      const width = readContentWidth(layout);
      if (!width.ok) issues.push("layout_unreadable");
      const speech = readRecord(layout, SPEECH_STORAGE_KEY, "preferences.load-speech", (json) => {
        const parsed = speechRecordSchema.safeParse(json);
        return parsed.success ? { rate: parsed.data.rate, voice: parsed.data.voice === null ? null : { ...parsed.data.voice } } : null;
      });
      if (!speech.ok) issues.push("speech_unreadable");
      return { preferences: { visual, contentWidth: width.value, speech: speech.value ?? defaultSpeechPreferences }, issues };
    },
    async saveVisual(profile) {
      const saved = await preferences.save(profile);
      if (saved.ok) return { ok: true };
      reportError("preferences.save", new Error(`${saved.error.kind}: ${saved.error.message}`));
      return { ok: false, reason: saved.error.kind === "ValidationError" ? "invalid" : "storage_failed" };
    },
    async saveContentWidth(contentWidth) {
      const validated = validateContentWidth(contentWidth);
      if (!validated.ok) return { ok: false, reason: "invalid" };
      return writeRecord(layout, LAYOUT_STORAGE_KEY, { version: 1, contentWidth: validated.value }, "preferences.save-layout");
    },
    async saveSpeech(speech) {
      if (!validateSpeechPreferences(speech)) return { ok: false, reason: "invalid" };
      return writeRecord(layout, SPEECH_STORAGE_KEY, { version: 1, rate: speech.rate, voice: speech.voice }, "preferences.save-speech");
    },
  };
}

function writeRecord(layout: KeyValueStorage, key: string, record: object, scope: string): SaveOutcome {
  try {
    layout.setItem(key, JSON.stringify(record));
    return { ok: true };
  } catch (error) {
    // Quota exceeded or storage disabled; the value still applies until Reader closes.
    reportError(scope, error);
    return { ok: false, reason: "storage_failed" };
  }
}
/** Reads a JSON record; `value` is `null` when absent, and `ok` is false when unreadable or invalid. */
function readRecord<T>(layout: KeyValueStorage, key: string, scope: string, parse: (json: unknown) => T | null): { readonly ok: boolean; readonly value: T | null } {
  let raw: string | null;
  try {
    raw = layout.getItem(key);
  } catch (error) {
    reportError(scope, error);
    return { ok: false, value: null };
  }
  if (raw === null) return { ok: true, value: null };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    // Corrupt record: reported as a load issue and replaced on the next save.
    return { ok: false, value: null };
  }
  const value = parse(json);
  return { ok: value !== null, value };
}
function readContentWidth(layout: KeyValueStorage): { readonly ok: boolean; readonly value: number } {
  let raw: string | null;
  try {
    raw = layout.getItem(LAYOUT_STORAGE_KEY);
  } catch (error) {
    reportError("preferences.load-layout", error);
    return { ok: false, value: DEFAULT_CONTENT_WIDTH };
  }
  if (raw === null) return { ok: true, value: DEFAULT_CONTENT_WIDTH };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    // Corrupt record: reported as a load issue and replaced on the next save.
    return { ok: false, value: DEFAULT_CONTENT_WIDTH };
  }
  const parsed = layoutRecordSchema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data.contentWidth } : { ok: false, value: DEFAULT_CONTENT_WIDTH };
}
