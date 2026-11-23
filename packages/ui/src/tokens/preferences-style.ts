import {
  defaultPreferences,
  preferenceRanges,
  themes,
  validatePreferences,
  type AccessibilityPreferences,
  type Theme,
} from "@accessibility/core";
import type { CSSProperties } from "react";

/** Custom properties written by `preferencesToStyle`; consumed by `tokens.css`. */
export interface PreferenceCustomProperties {
  readonly "--a11y-font-scale": string;
  readonly "--a11y-line-height": string;
}

export interface PreferenceAttributes {
  readonly "data-theme": Theme;
  readonly "data-reduce-motion": "true" | "false";
}

export interface PreferenceStyle {
  /** Pass to a React `style` prop, or set each entry with `style.setProperty`. */
  readonly style: CSSProperties & PreferenceCustomProperties;
  /** Spread onto the same element, or set each entry with `setAttribute`. */
  readonly attributes: PreferenceAttributes;
  /** The profile actually applied, after validation and clamping. */
  readonly applied: AccessibilityPreferences;
}

/**
 * Maps a preference profile to the CSS custom properties and data attributes used by
 * `tokens.css` (SF-7). The input is validated with core `validatePreferences`. A stored or
 * imported profile that fails validation never breaks the view: finite out-of-range numbers are
 * clamped to `preferenceRanges`, and any other invalid field falls back to its default.
 */
export function preferencesToStyle(input: unknown): PreferenceStyle {
  const validated = validatePreferences(input);
  const applied = validated.ok ? validated.value : repair(input);
  const custom: PreferenceCustomProperties = {
    "--a11y-font-scale": String(applied.fontScale),
    "--a11y-line-height": String(applied.lineHeight),
  };
  return {
    style: custom as CSSProperties & PreferenceCustomProperties,
    attributes: { "data-theme": applied.theme, "data-reduce-motion": applied.reduceMotion ? "true" : "false" },
    applied,
  };
}

function repair(input: unknown): AccessibilityPreferences {
  const record: Readonly<Record<string, unknown>> = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const theme = record["theme"];
  const repaired = {
    fontScale: clamp(record["fontScale"], preferenceRanges.fontScale, defaultPreferences.fontScale),
    lineHeight: clamp(record["lineHeight"], preferenceRanges.lineHeight, defaultPreferences.lineHeight),
    theme: isTheme(theme) ? theme : defaultPreferences.theme,
    reduceMotion: typeof record["reduceMotion"] === "boolean" ? record["reduceMotion"] : defaultPreferences.reduceMotion,
  };
  // Re-validate the repaired profile through core so the applied value always satisfies SF-7.
  const result = validatePreferences(repaired);
  return result.ok ? result.value : defaultPreferences;
}

function clamp(value: unknown, range: { readonly min: number; readonly max: number }, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, value));
}

function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (themes as readonly string[]).includes(value);
}
