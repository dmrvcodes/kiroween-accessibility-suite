import { defaultPreferences, preferenceRanges, validatePreferences } from "@accessibility/core";
import { describe, expect, it } from "vitest";
import { preferencesToStyle } from "./preferences-style";

describe("preferencesToStyle", () => {
  it("maps a valid profile to token custom properties and data attributes", () => {
    const result = preferencesToStyle({ fontScale: 1.75, lineHeight: 2, theme: "high-contrast", reduceMotion: true });
    expect(result.style).toEqual({ "--a11y-font-scale": "1.75", "--a11y-line-height": "2" });
    expect(result.attributes).toEqual({ "data-theme": "high-contrast", "data-reduce-motion": "true" });
  });

  it("maps the default profile to the light, full-motion defaults", () => {
    const result = preferencesToStyle(defaultPreferences);
    expect(result.attributes).toEqual({ "data-theme": "light", "data-reduce-motion": "false" });
    expect(result.style).toEqual({ "--a11y-font-scale": "1", "--a11y-line-height": "1.5" });
  });

  it("clamps finite out-of-range numbers to the core preference ranges", () => {
    const result = preferencesToStyle({ fontScale: 9, lineHeight: 0.2, theme: "dark", reduceMotion: false });
    expect(result.applied).toEqual({
      fontScale: preferenceRanges.fontScale.max,
      lineHeight: preferenceRanges.lineHeight.min,
      theme: "dark",
      reduceMotion: false,
    });
  });

  it("falls back to defaults for non-numeric, unknown or missing fields", () => {
    expect(preferencesToStyle({ fontScale: Number.NaN, lineHeight: "2", theme: "sepia" }).applied).toEqual(defaultPreferences);
    expect(preferencesToStyle(null).applied).toEqual(defaultPreferences);
    expect(preferencesToStyle({ ...defaultPreferences, extra: 1 }).applied).toEqual(defaultPreferences);
  });

  it("returns a profile that core validates even when repairing bad input", () => {
    for (const input of [{ fontScale: -1, lineHeight: 99, theme: 3, reduceMotion: "yes" }, "text", 42, []]) {
      expect(validatePreferences(preferencesToStyle(input).applied).ok).toBe(true);
    }
  });
});
