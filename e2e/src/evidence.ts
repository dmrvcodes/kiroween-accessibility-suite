/**
 * Evidence helpers: axe-core scans in the real browser, zoom/reflow checks with screenshots,
 * and a JSON evidence log. Output goes to `VERIFICATION_DIR` (default
 * `e2e/test-results/evidence`, git-ignored). Set it to a `docs/verification/` folder to keep a
 * run's evidence.
 */
import type { Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { ROOT } from "./services.ts";

const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

export const EVIDENCE_DIR = ((): string => {
  const configured = process.env.VERIFICATION_DIR;
  if (configured === undefined || configured === "") return join(ROOT, "e2e/test-results/evidence");
  return isAbsolute(configured) ? configured : join(ROOT, configured);
})();
mkdirSync(EVIDENCE_DIR, { recursive: true });

export interface AxeSummary {
  readonly view: string;
  readonly url: string;
  readonly violations: readonly { id: string; impact: string | null; help: string; nodes: readonly string[] }[];
  readonly passes: number;
  readonly incomplete: readonly { id: string; nodes: number }[];
}

/** WCAG 2.0–2.2 A/AA rules plus axe best practices, in the real browser (layout and contrast included). */
export async function runAxe(page: Page, view: string): Promise<AxeSummary> {
  const loaded = await page.evaluate("typeof window.axe === 'object'");
  // Evaluated over CDP, so extension-page CSP does not block it.
  if (loaded !== true) await page.evaluate(AXE_SOURCE);
  const result = (await page.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa","best-practice"] } })`)) as {
    violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
    passes: unknown[];
    incomplete: { id: string; nodes: unknown[] }[];
  };
  return {
    view,
    url: page.url().replace(/[?&]request=[^&]+/u, ""),
    violations: result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => node.target.join(" ")),
    })),
    passes: result.passes.length,
    incomplete: result.incomplete.map((item) => ({ id: item.id, nodes: item.nodes.length })),
  };
}

export interface ReflowResult {
  readonly view: string;
  readonly zoom: number;
  /** The page's own CSS viewport at 100 % before emulation. */
  readonly baseViewport: { readonly width: number; readonly height: number };
  readonly cssViewportWidth: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly horizontalOverflow: boolean;
  /** Outermost elements whose box ends past the right edge, with their width and text. */
  readonly overflowingElements: readonly { readonly element: string; readonly width: number; readonly text: string }[];
  readonly scrollingElements: readonly { readonly element: string; readonly scrollWidth: number; readonly clientWidth: number; readonly left: number; readonly right: number; readonly text: string }[];
  readonly screenshot: string;
}

/**
 * Emulates browser zoom by shrinking the CSS viewport to `width / zoom` with
 * `deviceScaleFactor = zoom` (CDP `Emulation.setDeviceMetricsOverride`), which is how page zoom
 * affects layout. This is an emulation, not the browser's zoom setting. The screenshot is taken
 * with CDP `Page.captureScreenshot` on the same session, so it shows the emulated layout at the
 * page's original pixel size (Playwright's `page.screenshot` re-applies its own viewport and
 * showed the unzoomed page in a first run). The page is scrolled to the top first.
 */
export async function checkReflow(page: Page, view: string, zooms: readonly number[] = [2, 4]): Promise<ReflowResult[]> {
  const baseViewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const results: ReflowResult[] = [];
  for (const zoom of zooms) results.push(await reflowAt(page, view, zoom, baseViewport));
  // Clearing the override also drops Playwright's own viewport emulation; restore it.
  const viewport = page.viewportSize();
  if (viewport !== null) await page.setViewportSize(viewport);
  return results;
}

async function reflowAt(page: Page, view: string, zoom: number, baseViewport: { width: number; height: number }): Promise<ReflowResult> {
  const session = await page.context().newCDPSession(page);
  const width = Math.round(baseViewport.width / zoom);
  const height = Math.round(baseViewport.height / zoom);
  await session.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: zoom, mobile: false });
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 0));
  const metrics = (await page.evaluate(`(() => {
    const root = document.documentElement;
    const over = [];
    const scrolling = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1) scrolling.push({ node: el, element: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).join(".") : ""), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, left: Math.round(r.left), right: Math.round(r.right), text: (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60) });
      if (r.width === 0 || r.right <= root.clientWidth || getComputedStyle(el).position === "fixed") continue;
      if (over.some((outer) => outer.node.contains(el))) continue;
      over.push({ node: el, element: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).join(".") : ""), width: Math.round(r.width), text: (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60) });
    }
    return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, over: over.slice(0, 12).map(({ node, ...rest }) => rest), scrolling: scrolling.slice(0, 12).map(({ node, ...rest }) => rest) };
  })()`)) as { scrollWidth: number; clientWidth: number; over: { element: string; width: number; text: string }[]; scrolling: { element: string; scrollWidth: number; clientWidth: number; left: number; right: number; text: string }[] };
  const fileName = `${view}-${zoom * 100}pct.png`;
  const shot = (await session.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  writeFileSync(join(EVIDENCE_DIR, "screenshots", fileName), Buffer.from(shot.data, "base64"));
  await session.send("Emulation.clearDeviceMetricsOverride");
  await session.detach();
  return {
    view,
    zoom,
    baseViewport,
    cssViewportWidth: width,
    scrollWidth: metrics.scrollWidth,
    clientWidth: metrics.clientWidth,
    horizontalOverflow: metrics.scrollWidth > metrics.clientWidth,
    overflowingElements: metrics.over,
    scrollingElements: metrics.scrolling,
    screenshot: `screenshots/${fileName}`,
  };
}

export function writeEvidence(name: string, value: unknown): void {
  writeFileSync(join(EVIDENCE_DIR, name), `${JSON.stringify(value, null, 2)}\n`);
}

mkdirSync(join(EVIDENCE_DIR, "screenshots"), { recursive: true });
