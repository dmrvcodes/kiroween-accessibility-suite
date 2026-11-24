/**
 * Caption display preferences (C-6, C-11). Pure; persisted through `preferences-store.ts`.
 *
 * Colours are a small set of named foreground/background pairs instead of free colour pickers,
 * so every choice is readable. Each pair must reach at least 4.5:1 (`meetsTextContrast`); the
 * schema rejects an ID whose pair does not, and a test checks every pair. `scheme` tells the
 * browser which native control rendering (radio buttons, scrollbars) suits the background.
 */
import { z } from "zod";
import { contrastRatio, meetsTextContrast } from "./contrast";

export const CAPTION_TEXT_SIZES = [100, 125, 150, 200, 250] as const;
export type CaptionTextSize = (typeof CAPTION_TEXT_SIZES)[number];

export interface CaptionColourPair {
  readonly id: string;
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly scheme: "light" | "dark";
}

export const CAPTION_COLOUR_PAIRS = [
  { id: "black-on-white", label: "Black on white", foreground: "#000000", background: "#ffffff", scheme: "light" },
  { id: "white-on-black", label: "White on black", foreground: "#ffffff", background: "#000000", scheme: "dark" },
  { id: "yellow-on-black", label: "Yellow on black", foreground: "#ffff00", background: "#000000", scheme: "dark" },
  { id: "black-on-yellow", label: "Black on yellow", foreground: "#000000", background: "#ffff00", scheme: "light" },
  { id: "white-on-blue", label: "White on dark blue", foreground: "#ffffff", background: "#002a5c", scheme: "dark" },
  { id: "black-on-cream", label: "Black on cream", foreground: "#000000", background: "#fbf3d5", scheme: "light" },
] as const satisfies readonly CaptionColourPair[];

export type CaptionColourPairId = (typeof CAPTION_COLOUR_PAIRS)[number]["id"];

const PAIR_IDS = CAPTION_COLOUR_PAIRS.map((pair) => pair.id) as [CaptionColourPairId, ...CaptionColourPairId[]];

export interface CaptionPreferences {
  /** Caption text size as a percentage of the standard caption size. */
  readonly textSize: CaptionTextSize;
  readonly colourPairId: CaptionColourPairId;
  /** Explicit opt-in; the system `prefers-reduced-motion` setting is honoured as well. */
  readonly reduceMotion: boolean;
  /** Deliberate screen-reader mode: announce provisional text politely, throttled. Off by default. */
  readonly announceProvisional: boolean;
}

export const DEFAULT_CAPTION_PREFERENCES: CaptionPreferences = Object.freeze({
  textSize: 125,
  colourPairId: "black-on-white",
  reduceMotion: false,
  announceProvisional: false,
});

const fieldSchemas = {
  textSize: z.literal(CAPTION_TEXT_SIZES),
  colourPairId: z.enum(PAIR_IDS).refine((id) => {
    const pair = colourPair(id);
    return meetsTextContrast(pair.foreground, pair.background);
  }, "The colour pair does not meet 4.5:1 contrast."),
  reduceMotion: z.boolean(),
  announceProvisional: z.boolean(),
};

export const captionPreferencesSchema = z.strictObject(fieldSchemas) satisfies z.ZodType<CaptionPreferences>;

export interface ParsedCaptionPreferences {
  readonly value: CaptionPreferences;
  /** `false` when any stored field was missing or invalid and fell back to its default. */
  readonly valid: boolean;
}

/**
 * Validates stored preferences. Each invalid or missing field falls back to its default on its
 * own, so one bad field does not reset the others; unknown fields are dropped.
 */
export function parseCaptionPreferences(raw: unknown): ParsedCaptionPreferences {
  const whole = captionPreferencesSchema.safeParse(raw);
  if (whole.success) return { value: whole.data, valid: true };
  const record: Readonly<Record<string, unknown>> = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const textSize = fieldSchemas.textSize.safeParse(record["textSize"]);
  const colourPairId = fieldSchemas.colourPairId.safeParse(record["colourPairId"]);
  const reduceMotion = fieldSchemas.reduceMotion.safeParse(record["reduceMotion"]);
  const announceProvisional = fieldSchemas.announceProvisional.safeParse(record["announceProvisional"]);
  return {
    value: {
      textSize: textSize.success ? textSize.data : DEFAULT_CAPTION_PREFERENCES.textSize,
      colourPairId: colourPairId.success ? colourPairId.data : DEFAULT_CAPTION_PREFERENCES.colourPairId,
      reduceMotion: reduceMotion.success ? reduceMotion.data : DEFAULT_CAPTION_PREFERENCES.reduceMotion,
      announceProvisional: announceProvisional.success
        ? announceProvisional.data
        : DEFAULT_CAPTION_PREFERENCES.announceProvisional,
    },
    valid: false,
  };
}

export function colourPair(id: CaptionColourPairId): CaptionColourPair {
  return CAPTION_COLOUR_PAIRS.find((pair) => pair.id === id) ?? CAPTION_COLOUR_PAIRS[0];
}

/** Option label with the measured ratio, e.g. "Yellow on black (19.5:1)". Rounded down. */
export function colourPairLabel(pair: CaptionColourPair): string {
  const ratio = Math.floor(contrastRatio(pair.foreground, pair.background) * 10) / 10;
  return `${pair.label} (${ratio.toFixed(1)}:1 contrast)`;
}

export interface CaptionSurfaceStyle {
  readonly "--caption-fg": string;
  readonly "--caption-bg": string;
  readonly "--caption-scale": string;
  readonly "--caption-scheme": "light" | "dark";
}

/** CSS custom properties applied to every caption surface (live caption, transcript, recovery). */
export function captionSurfaceStyle(preferences: CaptionPreferences): CaptionSurfaceStyle {
  const pair = colourPair(preferences.colourPairId);
  return {
    "--caption-fg": pair.foreground,
    "--caption-bg": pair.background,
    "--caption-scale": String(preferences.textSize / 100),
    "--caption-scheme": pair.scheme,
  };
}
