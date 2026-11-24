import { describe, expect, it } from "vitest";
import { contrastRatio, meetsTextContrast, relativeLuminance } from "../src/captions/contrast";
import {
  CAPTION_COLOUR_PAIRS,
  DEFAULT_CAPTION_PREFERENCES,
  captionPreferencesSchema,
  captionSurfaceStyle,
  colourPairLabel,
  parseCaptionPreferences,
} from "../src/captions/preferences-model";
import { CAPTION_PREFERENCES_STORAGE_KEY, createCaptionPreferencesStore } from "../src/captions/preferences-store";

function memoryArea(initial: Record<string, unknown> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    get: (key: string) => Promise.resolve(items.has(key) ? { [key]: items.get(key) } : {}),
    set: (next: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(next)) items.set(key, structuredClone(value));
      return Promise.resolve();
    },
  };
}

describe("contrastRatio (WCAG 2.2)", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#ffffff", "#777777")).toBe(contrastRatio("#777777", "#ffffff"));
    expect(meetsTextContrast("#777777", "#ffffff")).toBe(false);
    expect(meetsTextContrast("#767676", "#ffffff")).toBe(true);
  });

  it("rejects colours that are not #rrggbb", () => {
    expect(() => relativeLuminance("red")).toThrow(RangeError);
    expect(() => contrastRatio("#fff", "#000000")).toThrow(RangeError);
  });

  it("offers only colour pairs that reach at least 4.5:1", () => {
    for (const pair of CAPTION_COLOUR_PAIRS) {
      expect(contrastRatio(pair.foreground, pair.background), pair.id).toBeGreaterThanOrEqual(4.5);
    }
    expect(colourPairLabel(CAPTION_COLOUR_PAIRS[0])).toBe("Black on white (21.0:1 contrast)");
  });
});

describe("caption preferences schema (C-6)", () => {
  it("accepts the defaults and announces provisional text only by opt-in", () => {
    expect(captionPreferencesSchema.safeParse(DEFAULT_CAPTION_PREFERENCES).success).toBe(true);
    expect(DEFAULT_CAPTION_PREFERENCES.announceProvisional).toBe(false);
  });

  it("repairs each invalid field on its own and drops unknown fields", () => {
    const parsed = parseCaptionPreferences({
      textSize: 175,
      colourPairId: "yellow-on-black",
      reduceMotion: "yes",
      announceProvisional: true,
      extra: "ignored",
    });
    expect(parsed.valid).toBe(false);
    expect(parsed.value).toEqual({
      textSize: DEFAULT_CAPTION_PREFERENCES.textSize,
      colourPairId: "yellow-on-black",
      reduceMotion: false,
      announceProvisional: true,
    });
    expect(parseCaptionPreferences({ ...DEFAULT_CAPTION_PREFERENCES, colourPairId: "grey-on-grey" }).value.colourPairId).toBe(
      "black-on-white",
    );
    expect(parseCaptionPreferences(null)).toEqual({ value: DEFAULT_CAPTION_PREFERENCES, valid: false });
  });

  it("maps preferences to caption CSS variables", () => {
    expect(captionSurfaceStyle({ ...DEFAULT_CAPTION_PREFERENCES, textSize: 200, colourPairId: "yellow-on-black" })).toEqual({
      "--caption-fg": "#ffff00",
      "--caption-bg": "#000000",
      "--caption-scale": "2",
      "--caption-scheme": "dark",
    });
  });
});

describe("caption preferences store", () => {
  it("round-trips through storage and reports repaired values", async () => {
    const area = memoryArea();
    const store = createCaptionPreferencesStore(area);
    expect(await store.load()).toEqual({ value: DEFAULT_CAPTION_PREFERENCES, repaired: false });
    const chosen = { textSize: 250, colourPairId: "white-on-blue", reduceMotion: true, announceProvisional: true } as const;
    await store.save(chosen);
    expect(await store.load()).toEqual({ value: chosen, repaired: false });
    area.items.set(CAPTION_PREFERENCES_STORAGE_KEY, { ...chosen, textSize: "huge" });
    expect(await store.load()).toEqual({ value: { ...chosen, textSize: DEFAULT_CAPTION_PREFERENCES.textSize }, repaired: true });
  });

  it("refuses to save an invalid profile", async () => {
    const store = createCaptionPreferencesStore(memoryArea());
    await expect(store.save({ ...DEFAULT_CAPTION_PREFERENCES, textSize: 300 as 250 })).rejects.toThrow();
  });
});
