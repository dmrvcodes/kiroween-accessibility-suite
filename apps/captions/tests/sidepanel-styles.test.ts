import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * jsdom has no layout engine, so 400% zoom is measured in the browser run (`pnpm test:e2e`).
 * This guards the stylesheet rules that fixed horizontal scrolling there (Task 14, Chrome 158:
 * at 400% the default 360 px side panel is 90 CSS px wide and words, buttons and the recovery
 * fieldset were wider than that).
 */
const css = readFileSync(fileURLToPath(new URL("../entrypoints/sidepanel/style.css", import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "u").exec(css);
  if (match?.[1] === undefined) throw new Error(`No rule for ${selector}`);
  return match[1];
}

describe("side panel reflow styles (C-11, 400% zoom)", () => {
  it("breaks long words instead of widening the panel", () => {
    expect(rule("body")).toMatch(/overflow-wrap:\s*anywhere/u);
  });

  it("keeps buttons within the panel width", () => {
    expect(rule("button")).toMatch(/max-width:\s*100%/u);
  });

  it("lets the recovery fieldset shrink below its content width", () => {
    expect(rule(".recovery fieldset")).toMatch(/min-inline-size:\s*0/u);
  });
});
