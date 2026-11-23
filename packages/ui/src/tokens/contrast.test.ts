// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { themes, type Theme } from "@accessibility/core";
import { describe, expect, it } from "vitest";

/**
 * WCAG 2.2 contrast of every colour pair the shared tokens use (SF-7). Ratios are computed from
 * tokens.css itself, so the file cannot drift from this check. Recorded values (rounded down):
 *
 * | Pair (foreground on background)            | Min   | light | dark  | high-contrast |
 * |--------------------------------------------|-------|-------|-------|---------------|
 * | fg on bg                                   | 4.5   | 17.40 | 16.59 | 21.00         |
 * | muted on bg                                | 4.5   |  8.45 |  9.97 | 16.83         |
 * | accent (link text) on bg                   | 4.5   |  6.39 |  8.89 | 19.56         |
 * | on-accent (button text) on accent          | 4.5   |  6.39 |  7.96 | 19.56         |
 * | fg on status-bg                            | 4.5   | 15.63 | 12.79 | 21.00         |
 * | error-fg on error-bg                       | 4.5   |  7.97 |  9.66 | 14.43         |
 * | error-fg on bg                             | 4.5   |  9.11 | 11.03 | 21.00         |
 * | muted on disabled-bg                       | 4.5   |  7.48 |  7.64 | 16.83         |
 * | border (control boundary) on bg            | 3     |  8.45 |  9.97 | 21.00         |
 * | accent (status bar, button) on status-bg   | 3     |  5.74 |  6.85 | 19.56         |
 * | focus on bg                                | 3     |  6.39 |  8.89 | 19.56         |
 * | focus on status-bg                         | 3     |  5.74 |  6.85 | 19.56         |
 * | focus on error-bg                          | 3     |  5.58 |  7.79 | 13.44         |
 * | focus on disabled-bg                       | 3     |  5.65 |  6.81 | 19.56         |
 */
const pairs: readonly { readonly fg: string; readonly bg: string; readonly min: 4.5 | 3 }[] = [
  { fg: "fg", bg: "bg", min: 4.5 },
  { fg: "muted", bg: "bg", min: 4.5 },
  { fg: "accent", bg: "bg", min: 4.5 },
  { fg: "on-accent", bg: "accent", min: 4.5 },
  { fg: "fg", bg: "status-bg", min: 4.5 },
  { fg: "error-fg", bg: "error-bg", min: 4.5 },
  { fg: "error-fg", bg: "bg", min: 4.5 },
  { fg: "muted", bg: "disabled-bg", min: 4.5 },
  { fg: "border", bg: "bg", min: 3 },
  { fg: "accent", bg: "status-bg", min: 3 },
  { fg: "focus", bg: "bg", min: 3 },
  { fg: "focus", bg: "status-bg", min: 3 },
  { fg: "focus", bg: "error-bg", min: 3 },
  { fg: "focus", bg: "disabled-bg", min: 3 },
];

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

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
