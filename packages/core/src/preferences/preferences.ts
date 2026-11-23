import { toSafePath, validationError, type Result, type ValidationError } from "../documents/document.errors";
import {
  accessibilityPreferencesSchema,
  preferencesPatchSchema,
  themes,
  type ParsedAccessibilityPreferences,
} from "./preferences.schema";

export type Theme = (typeof themes)[number];

/** Schema-v1 accessibility preference profile (SF-7). Ranges: see `preferenceRanges`. */
export interface AccessibilityPreferences {
  readonly fontScale: number;
  readonly lineHeight: number;
  readonly theme: Theme;
  /**
   * Explicit opt-in to reduced motion. Applications should reduce motion when this is `true`
   * or when the system reports `prefers-reduced-motion: reduce`.
   */
  readonly reduceMotion: boolean;
}

/** A change to some preference fields. Omitted fields keep their current value. */
export type PreferencesPatch = { readonly [Key in keyof AccessibilityPreferences]?: AccessibilityPreferences[Key] };

export type PreferencesResult<T> = Result<T, ValidationError>;

/** Profile used when nothing has been saved yet. */
export const defaultPreferences: AccessibilityPreferences = Object.freeze({
  fontScale: 1,
  lineHeight: 1.5,
  theme: "light",
  reduceMotion: false,
});

/** Validates untrusted input and returns a freshly constructed, allowlisted profile. */
export function validatePreferences(input: unknown): PreferencesResult<AccessibilityPreferences> {
  const parsed = accessibilityPreferencesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: toValidationError(parsed.error.issues[0], "The preference profile is invalid") };
  }
  return { ok: true, value: copyPreferences(parsed.data) };
}

/**
 * Applies `patch` to `current` and returns the new profile. If any field is unknown or outside
 * its allowed range the whole update is rejected with a `ValidationError` naming the field, and
 * the caller keeps `current`, which this function never mutates (SF-7). The patch is validated
 * at runtime because UI values (for example `NaN` from an empty number field) may not match its
 * static type.
 */
export function updatePreferences(current: AccessibilityPreferences, patch: PreferencesPatch): PreferencesResult<AccessibilityPreferences> {
  const parsedPatch = preferencesPatchSchema.safeParse(patch);
  if (!parsedPatch.success) {
    return { ok: false, error: toValidationError(parsedPatch.error.issues[0], "The preference update is invalid") };
  }

  const change = parsedPatch.data;
  return validatePreferences({
    fontScale: change.fontScale ?? current.fontScale,
    lineHeight: change.lineHeight ?? current.lineHeight,
    theme: change.theme ?? current.theme,
    reduceMotion: change.reduceMotion ?? current.reduceMotion,
  });
}

/** Reconstructs a profile from allowlisted fields so extra runtime properties never propagate. */
export function copyPreferences(preferences: AccessibilityPreferences | ParsedAccessibilityPreferences): AccessibilityPreferences {
  return {
    fontScale: preferences.fontScale,
    lineHeight: preferences.lineHeight,
    theme: preferences.theme,
    reduceMotion: preferences.reduceMotion,
  };
}

function toValidationError(issue: { readonly path: readonly PropertyKey[]; readonly message: string } | undefined, fallback: string) {
  return validationError(toSafePath(issue?.path), issue?.message ?? fallback);
}
