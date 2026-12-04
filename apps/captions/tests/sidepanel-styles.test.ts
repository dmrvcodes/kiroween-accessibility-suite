import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * jsdom has no layout engine, so 400% zoom is measured in the browser run (`pnpm test:e2e`).
 * This guards the declared emergency-wrapping strategy; it does not prove the rendered layout
 * has no horizontal scrolling. Re-measure 400% zoom in the hosted browser validation run.
 */
const css = readFileSync(fileURLToPath(new URL("../entrypoints/sidepanel/style.css", import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "u").exec(css);
  if (match?.[1] === undefined) throw new Error(`No rule for ${selector}`);
  return match[1];
}

describe("side panel reflow styles (C-11, 400% zoom)", () => {
  it("allows long tokens to shrink the panel's min-content width", () => {
    expect(rule("body")).toMatch(/overflow-wrap:\s*anywhere/u);
  });

  it("reserves a stable-width recovery count slot", () => {
    expect(rule(".recovery-count__value")).toMatch(/inline-size:\s*4ch/u);
    expect(rule(".recovery-count__visible")).toMatch(/max-inline-size:\s*100%/u);
  });

  it("keeps buttons within the panel width", () => {
    expect(rule("button")).toMatch(/max-width:\s*100%/u);
  });

  it("lets the recovery fieldset shrink below its content width", () => {
    expect(rule(".recovery fieldset")).toMatch(/min-inline-size:\s*0/u);
  });
});

describe("side panel visual states (Task 15.d)", () => {
  it("draws a dashed rule only for provisional text, never for unavailable buttons", () => {
    expect(rule(".interim")).toMatch(/dashed/u);
    const dashed = [...css.matchAll(/([^{}]+)\{([^}]*dashed[^}]*)\}/gu)].map((match) => (match[1] ?? "").trim());
    expect(dashed).toEqual([".interim"]);
  });

  it("does not make the header sticky, so it cannot cover focused content", () => {
    expect(css).not.toMatch(/position:\s*(sticky|fixed)/u);
  });
});
