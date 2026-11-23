import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  defaultPreferences,
  updatePreferences,
  validatePreferences,
  type AccessibilityPreferences,
  type PreferencesPatch,
} from "./preferences";
import { preferenceRanges, themes } from "./preferences.schema";

const profile: AccessibilityPreferences = { fontScale: 1.5, lineHeight: 1.8, theme: "high-contrast", reduceMotion: true };

describe("preference validation (SF-2, SF-7)", () => {
  it("accepts the defaults and range boundaries", () => {
    expect(validatePreferences(defaultPreferences)).toEqual({ ok: true, value: defaultPreferences });
    for (const fontScale of [preferenceRanges.fontScale.min, preferenceRanges.fontScale.max]) {
      for (const lineHeight of [preferenceRanges.lineHeight.min, preferenceRanges.lineHeight.max]) {
        expect(validatePreferences({ ...profile, fontScale, lineHeight }).ok).toBe(true);
      }
    }
  });

  it.each([
    ["font scale below range", { fontScale: 0.79 }, ["fontScale"]],
    ["font scale above range", { fontScale: 3.01 }, ["fontScale"]],
    ["non-finite font scale", { fontScale: Number.NaN }, ["fontScale"]],
    ["line height below range", { lineHeight: 0.99 }, ["lineHeight"]],
    ["line height above range", { lineHeight: Number.POSITIVE_INFINITY }, ["lineHeight"]],
    ["unknown theme", { theme: "sepia" }, ["theme"]],
    ["non-boolean reduce motion", { reduceMotion: "yes" }, ["reduceMotion"]],
  ])("rejects a %s with a safe path", (_name, override, path) => {
    expect(validatePreferences({ ...profile, ...override })).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", code: "validation_error", path },
    });
  });

  it("rejects missing and unknown fields", () => {
    expect(validatePreferences({ fontScale: 1, lineHeight: 1.5, theme: "light" })).toMatchObject({
      ok: false,
      error: { path: ["reduceMotion"] },
    });
    expect(validatePreferences({ ...profile, contentWidth: 60 }).ok).toBe(false);
  });
});

describe("updatePreferences (SF-7)", () => {
  it("applies a partial change and keeps other fields", () => {
    expect(updatePreferences(profile, { theme: "dark", fontScale: 2 })).toEqual({
      ok: true,
      value: { fontScale: 2, lineHeight: 1.8, theme: "dark", reduceMotion: true },
    });
  });

  it("rejects an out-of-range or unknown change and leaves the prior profile intact", () => {
    const snapshot = { ...profile };
    expect(updatePreferences(profile, { theme: "dark", lineHeight: 4 })).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", path: ["lineHeight"] },
    });
    expect(updatePreferences(profile, { contentWidth: 60 } as PreferencesPatch)).toMatchObject({
      ok: false,
      error: { kind: "ValidationError" },
    });
    expect(profile).toEqual(snapshot);
  });

  it("never yields an invalid profile and never mutates the current profile", () => {
    const validProfile = fc.record({
      fontScale: fc.double({ min: preferenceRanges.fontScale.min, max: preferenceRanges.fontScale.max, noNaN: true }),
      lineHeight: fc.double({ min: preferenceRanges.lineHeight.min, max: preferenceRanges.lineHeight.max, noNaN: true }),
      theme: fc.constantFrom(...themes),
      reduceMotion: fc.boolean(),
    });
    // Numbers cover in-range, out-of-range, NaN and infinities; other fields include wrong types.
    const patch = fc.record(
      {
        fontScale: fc.oneof(fc.double(), fc.double({ min: 0, max: 4 })),
        lineHeight: fc.oneof(fc.double(), fc.double({ min: 0, max: 4 })),
        theme: fc.oneof(fc.constantFrom<unknown>(...themes), fc.string()),
        reduceMotion: fc.oneof(fc.boolean(), fc.constantFrom<unknown>("true", 0, null)),
      },
      { requiredKeys: [] },
    );

    fc.assert(
      fc.property(validProfile, patch, (current, change) => {
        const snapshot = { ...current };
        const result = updatePreferences(current, change as PreferencesPatch);
        expect(current).toEqual(snapshot);
        if (result.ok) {
          expect(validatePreferences(result.value)).toEqual({ ok: true, value: result.value });
          expect(result.value).toEqual({ ...current, ...change });
        } else {
          expect(result.error.kind).toBe("ValidationError");
          expect(result.error.path.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 300 },
    );
  });
});
