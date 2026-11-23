import { z } from "zod";

export const themes = ["light", "dark", "high-contrast"] as const;

/**
 * Allowed schema-v1 ranges (inclusive).
 *
 * - `fontScale` multiplies the application's base text size. 0.8 keeps text legible; 3 allows
 *   large text inside the view, and browser zoom (up to 400%) still applies on top.
 * - `lineHeight` is a unitless CSS line-height. The default 1.5 matches WCAG 2.2 SC 1.4.12.
 */
export const preferenceRanges = {
  fontScale: { min: 0.8, max: 3 },
  lineHeight: { min: 1, max: 3 },
} as const;

const fontScaleSchema = z.number().finite().min(preferenceRanges.fontScale.min).max(preferenceRanges.fontScale.max);
const lineHeightSchema = z.number().finite().min(preferenceRanges.lineHeight.min).max(preferenceRanges.lineHeight.max);
const themeSchema = z.enum(themes);
const reduceMotionSchema = z.boolean();

export const accessibilityPreferencesSchema = z
  .object({
    fontScale: fontScaleSchema,
    lineHeight: lineHeightSchema,
    theme: themeSchema,
    reduceMotion: reduceMotionSchema,
  })
  .strict();

/** A partial change to a profile. Unknown fields are rejected. */
export const preferencesPatchSchema = z
  .object({
    fontScale: fontScaleSchema.optional(),
    lineHeight: lineHeightSchema.optional(),
    theme: themeSchema.optional(),
    reduceMotion: reduceMotionSchema.optional(),
  })
  .strict();

export type ParsedAccessibilityPreferences = z.infer<typeof accessibilityPreferencesSchema>;
