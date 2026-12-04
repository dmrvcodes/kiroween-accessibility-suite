// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { themes, type Theme } from "@accessibility/core";
import { describe, expect, it } from "vitest";

/**
 * WCAG 2.2 contrast of every colour pair the shared tokens use (SF-7). Ratios are computed from
 * tokens.css itself, so the file cannot drift from this check. Recorded values (rounded down),
 * 2026-12-04 palette (light, "Kiroween night" dark, high-contrast):
 *
 * | Pair (foreground on background) | Used for                       | Min | light | dark  | high-contrast |
 * |---------------------------------|--------------------------------|-----|-------|-------|---------------|
 * | fg on bg                        | body text                      | 4.5 | 15.14 | 17.19 | 21.00 |
 * | fg on surface                   | card text                      | 4.5 | 16.51 | 15.93 | 21.00 |
 * | fg on surface-raised            | raised text, badges            | 4.5 | 16.51 | 14.31 | 21.00 |
 * | muted on bg                     | secondary text                 | 4.5 |  7.17 | 10.69 | 16.82 |
 * | muted on surface                | secondary text on cards        | 4.5 |  7.81 |  9.91 | 16.82 |
 * | muted on surface-raised         | secondary text, raised         | 4.5 |  7.81 |  8.90 | 16.82 |
 * | accent on bg                    | link text                      | 4.5 |  6.46 |  8.23 | 19.55 |
 * | accent on surface               | quiet button text              | 4.5 |  7.04 |  7.63 | 19.55 |
 * | accent on accent-soft           | quiet button hover             | 4.5 |  5.99 |  6.23 | 19.55 |
 * | on-accent on accent             | primary button                 | 4.5 |  7.04 |  8.04 | 19.55 |
 * | on-accent on accent-hover       | primary button hover           | 4.5 |  9.20 |  9.79 | 21.00 |
 * | fg on accent-soft               | secondary hover, accent badge  | 4.5 | 14.03 | 13.02 | 21.00 |
 * | fg on status-bg                 | status, callout, info badge    | 4.5 | 14.63 | 13.90 | 21.00 |
 * | success-fg on success-bg        | Live badge                     | 4.5 |  6.07 | 10.02 | 16.64 |
 * | success-fg on surface           | success text                   | 4.5 |  6.99 | 11.52 | 16.64 |
 * | warning-fg on warning-bg        | Reconnecting badge             | 4.5 |  6.31 | 10.45 | 19.55 |
 * | warning-fg on surface           | warning text                   | 4.5 |  7.10 | 12.49 | 19.55 |
 * | error-fg on error-bg            | alert, error badge             | 4.5 |  6.49 |  9.42 | 14.43 |
 * | error-fg on bg                  | field error                    | 4.5 |  6.81 | 11.29 | 21.00 |
 * | error-fg on surface             | field error on a card          | 4.5 |  7.42 | 10.47 | 21.00 |
 * | on-danger on danger             | danger button                  | 4.5 |  6.57 |  8.09 |  8.65 |
 * | on-danger on danger-hover       | danger button hover            | 4.5 |  8.72 | 10.14 | 21.00 |
 * | muted on disabled-bg            | unavailable button             | 4.5 |  6.73 |  8.48 | 16.82 |
 * | muted on accent-soft            | text on a tinted review card   | 4.5 |  6.64 |  8.10 | 16.82 |
 * | border on bg                    | control boundary               | 3   |  4.90 |  6.55 | 21.00 |
 * | border on surface               | control boundary on a card     | 3   |  5.34 |  6.07 | 21.00 |
 * | border on surface-raised        | control boundary, raised       | 3   |  5.34 |  5.45 | 21.00 |
 * | border on accent-soft           | control boundary, tinted card  | 3   |  4.54 |  4.96 | 21.00 |
 * | accent on status-bg             | status bar, callout edge       | 3   |  6.24 |  6.65 | 19.55 |
 * | accent on surface               | primary fill against its card  | 3   |  7.04 |  7.63 | 19.55 |
 * | danger on surface               | danger fill against its card   | 3   |  6.57 |  7.78 |  8.65 |
 * | focus on bg                     | focus ring                     | 3   |  6.46 | 10.68 | 19.55 |
 * | focus on surface                | focus ring                     | 3   |  7.04 |  9.90 | 19.55 |
 * | focus on surface-raised         | focus ring                     | 3   |  7.04 |  8.89 | 19.55 |
 * | focus on status-bg              | focus ring                     | 3   |  6.24 |  8.64 | 19.55 |
 * | focus on accent-soft            | focus ring                     | 3   |  5.99 |  8.09 | 19.55 |
 * | focus on error-bg               | focus ring                     | 3   |  6.16 |  8.91 | 13.43 |
 * | focus on disabled-bg            | focus ring                     | 3   |  6.06 |  8.48 | 19.55 |
 *
 * `hairline` is decorative (a card edge next to a surface that already differs) and is exempt.
 * Text on a primary or danger fill is ≥ 4.5:1, so button labels pass as normal-size text.
 */
const pairs: readonly { readonly fg: string; readonly bg: string; readonly min: 4.5 | 3 }[] = [
  { fg: "fg", bg: "bg", min: 4.5 },
  { fg: "fg", bg: "surface", min: 4.5 },
  { fg: "fg", bg: "surface-raised", min: 4.5 },
  { fg: "muted", bg: "bg", min: 4.5 },
  { fg: "muted", bg: "surface", min: 4.5 },
  { fg: "muted", bg: "surface-raised", min: 4.5 },
  { fg: "accent", bg: "bg", min: 4.5 },
  { fg: "accent", bg: "surface", min: 4.5 },
  { fg: "accent", bg: "accent-soft", min: 4.5 },
  { fg: "on-accent", bg: "accent", min: 4.5 },
  { fg: "on-accent", bg: "accent-hover", min: 4.5 },
  { fg: "fg", bg: "accent-soft", min: 4.5 },
  { fg: "fg", bg: "status-bg", min: 4.5 },
  { fg: "success-fg", bg: "success-bg", min: 4.5 },
  { fg: "success-fg", bg: "surface", min: 4.5 },
  { fg: "warning-fg", bg: "warning-bg", min: 4.5 },
  { fg: "warning-fg", bg: "surface", min: 4.5 },
  { fg: "error-fg", bg: "error-bg", min: 4.5 },
  { fg: "error-fg", bg: "bg", min: 4.5 },
  { fg: "error-fg", bg: "surface", min: 4.5 },
  { fg: "on-danger", bg: "danger", min: 4.5 },
  { fg: "on-danger", bg: "danger-hover", min: 4.5 },
  { fg: "muted", bg: "disabled-bg", min: 4.5 },
  { fg: "muted", bg: "accent-soft", min: 4.5 },
  { fg: "border", bg: "bg", min: 3 },
  { fg: "border", bg: "surface", min: 3 },
  { fg: "border", bg: "surface-raised", min: 3 },
  { fg: "border", bg: "accent-soft", min: 3 },
  { fg: "accent", bg: "status-bg", min: 3 },
  { fg: "danger", bg: "surface", min: 3 },
  { fg: "focus", bg: "bg", min: 3 },
  { fg: "focus", bg: "surface", min: 3 },
  { fg: "focus", bg: "surface-raised", min: 3 },
  { fg: "focus", bg: "status-bg", min: 3 },
  { fg: "focus", bg: "accent-soft", min: 3 },
  { fg: "focus", bg: "error-bg", min: 3 },
  { fg: "focus", bg: "disabled-bg", min: 3 },
];
/** Decorative tokens: defined in every theme, but not used where contrast is required. */
const decorative: ReadonlySet<string> = new Set(["hairline"]);

// Comments are removed first, so a comment above a theme block does not hide its selector.
const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

function themeColors(theme: Theme): ReadonlyMap<string, string> {
  const selector = `[data-theme="${theme}"]`;
  const block = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((match) => (match[1] ?? "").split(",").map((part: string) => part.trim()).includes(selector));
  if (block === undefined) throw new Error(`tokens.css has no ${selector} block`);
  const colors = new Map<string, string>();
  for (const match of (block[2] ?? "").matchAll(/--a11y-color-([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    colors.set(match[1] ?? "", (match[2] ?? "").toLowerCase());
  }
  return colors;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe("token contrast (WCAG 2.2 AA)", () => {
  it("computes the WCAG reference ratio for black on white", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it("defines the same colour tokens for every core theme", () => {
    const names = [...themeColors("light").keys()].sort();
    expect(names.length).toBeGreaterThan(0);
    for (const theme of themes) expect([...themeColors(theme).keys()].sort()).toEqual(names);
  });

  it("checks every colour token in at least one pair unless it is decorative", () => {
    const checked = new Set(pairs.flatMap(({ fg, bg }) => [fg, bg]));
    const unchecked = [...themeColors("light").keys()].filter((name) => !checked.has(name) && !decorative.has(name));
    expect(unchecked).toEqual([]);
  });

  for (const theme of themes) {
    it(`meets text ≥ 4.5:1 and UI/focus ≥ 3:1 in the ${theme} theme`, () => {
      const colors = themeColors(theme);
      const failures = pairs.flatMap(({ fg, bg, min }) => {
        const ratio = contrastRatio(colors.get(fg) ?? "", colors.get(bg) ?? "");
        return ratio >= min ? [] : [`${fg} on ${bg}: ${ratio.toFixed(2)} < ${min}`];
      });
      expect(failures).toEqual([]);
    });
  }
});
