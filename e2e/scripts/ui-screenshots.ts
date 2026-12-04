/**
 * Captions side panel screenshots and axe scans for the visual redesign (Captions Task 15.d).
 * Local only: the fake-provider gateway and the demo server from `src/services.ts`, branded
 * Chrome in a fresh temporary profile from `src/browser.ts`, and the unpacked development build
 * (`pnpm --filter @accessibility/captions build` first). No hosted service is contacted.
 *
 *   VERIFICATION_DIR=docs/verification/2026-12-04-ui-redesign \
 *     pnpm --filter @accessibility/e2e exec node --experimental-strip-types scripts/ui-screenshots.ts
 *
 * Writes `<view>.png` (panel viewport), `*-200pct.png`/`*-400pct.png` (emulated zoom) under
 * `screenshots/`, plus `axe-results.json` and `reflow-results.json`. Themes are switched with
 * emulated `prefers-color-scheme` / `prefers-contrast`, which the panel follows.
 */
import type { Page } from "@playwright/test";
import { join } from "node:path";
import { launchSuite } from "../src/browser.ts";
import { checkReflow, EVIDENCE_DIR, runAxe, writeEvidence, type AxeSummary, type ReflowResult } from "../src/evidence.ts";
import { DEMO_ORIGIN, startServices } from "../src/services.ts";

const services = await startServices();
const suite = await launchSuite({ viewport: { width: 1280, height: 800 } });
const axe: AxeSummary[] = [];
const reflow: ReflowResult[] = [];
const shots: string[] = [];
const PANEL_WIDTH = Number(process.env.PANEL_WIDTH ?? "360");

/** The whole panel page, or one section of it (`selector`), at the fixed panel width. */
async function shot(panel: Page, name: string, selector?: string): Promise<void> {
  await panel.waitForTimeout(300);
  const path = join(EVIDENCE_DIR, "screenshots", `${name}.png`);
  if (selector === undefined) await panel.screenshot({ path, fullPage: true });
  else await panel.locator(selector).first().screenshot({ path });
  shots.push(`screenshots/${name}.png`);
}

async function theme(panel: Page, colorScheme: "light" | "dark", contrast: "more" | "no-preference" = "no-preference"): Promise<void> {
  await panel.emulateMedia({ colorScheme, contrast });
  await panel.waitForFunction((expected) => document.documentElement.getAttribute("data-theme") === expected, contrast === "more" ? "high-contrast" : colorScheme);
}

try {
  const demo = await suite.context.newPage();
  await demo.goto(`${DEMO_ORIGIN}/`);
  await demo.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>("video[data-captions-demo-media]");
    if (video === null) throw new Error("no demo video");
    video.loop = true;
    return video.play();
  });
  // The demo lesson page judges see first: 100 % (viewport and full page), axe, 200 %/400 % reflow.
  await demo.waitForTimeout(500);
  await demo.screenshot({ path: join(EVIDENCE_DIR, "screenshots", "demo-lesson.png") });
  shots.push("screenshots/demo-lesson.png");
  await demo.screenshot({ path: join(EVIDENCE_DIR, "screenshots", "demo-lesson-page.png"), fullPage: true });
  shots.push("screenshots/demo-lesson-page.png");
  axe.push(await runAxe(demo, "demo-lesson"));
  reflow.push(...(await checkReflow(demo, "demo-lesson")));
  await suite.triggerAction(suite.captionsId, demo);
  const panel = await suite.sidePanel();
  await panel.getByRole("heading", { level: 1, name: "Captions" }).waitFor();
  const size = await panel.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio }));
  console.log("side panel viewport as opened", size);
  // A fixed narrow side-panel width, so every screenshot and zoom check uses the same layout.
  await panel.setViewportSize({ width: PANEL_WIDTH, height: 720 });

  await theme(panel, "light");
  await shot(panel, "stopped-light");
  axe.push(await runAxe(panel, "stopped-light"));
  await theme(panel, "dark");
  await shot(panel, "stopped-dark");
  axe.push(await runAxe(panel, "stopped-dark"));
  await theme(panel, "dark", "more");
  await panel.screenshot({ path: join(EVIDENCE_DIR, "screenshots", "stopped-high-contrast.png") });
  shots.push("screenshots/stopped-high-contrast.png");
  axe.push(await runAxe(panel, "stopped-high-contrast"));
  await theme(panel, "light");

  // Unlock (development build), consent and Start.
  await panel.getByRole("textbox", { name: "Access code" }).fill(services.accessCode);
  await panel.getByRole("button", { name: "Unlock captions" }).click();
  await panel.getByRole("region", { name: "Caption access" }).getByText(/Caption access is active until/u).waitFor();
  await panel.getByRole("checkbox", { name: /I understand that this tab's audio/u }).check();
  await panel.getByRole("button", { name: "Start captions" }).click();
  await panel.waitForFunction(() => document.querySelectorAll('[role="log"] li').length >= 4, undefined, { timeout: 30_000 });
  await panel.locator(".interim").first().waitFor({ timeout: 10_000 }).catch(() => undefined);
  await shot(panel, "active-light-page");
  await shot(panel, "active-light", ".live-card");
  axe.push(await runAxe(panel, "active-light"));
  await theme(panel, "dark");
  await shot(panel, "active-dark-page");
  await shot(panel, "active-dark", ".live-card");
  axe.push(await runAxe(panel, "active-dark"));

  // Caption display: white on dark blue suits the night theme (an explicit preference).
  await panel.getByRole("region", { name: "Caption display" }).locator("summary").click();
  await panel.getByRole("combobox", { name: "Caption colours" }).selectOption("white-on-blue");
  await shot(panel, "active-dark-white-on-blue", ".live-card");
  await panel.getByRole("combobox", { name: "Caption colours" }).selectOption("black-on-white");
  await panel.getByRole("region", { name: "Caption display" }).locator("summary").click();

  // Saved transcripts while the session runs (the in-progress transcript), before any zoom emulation.
  await panel.getByRole("region", { name: "Saved transcripts" }).locator("summary").click();
  await panel.getByRole("button", { name: "Open transcript" }).first().click();
  await panel.getByRole("heading", { name: /^Transcript:/u }).waitFor();
  await shot(panel, "saved-transcript-light", ".library");
  axe.push(await runAxe(panel, "saved-transcript-light"));
  await panel.getByRole("button", { name: "Close transcript" }).click();
  await panel.getByRole("region", { name: "Saved transcripts" }).locator("summary").click();

  await panel.getByRole("button", { name: "Recover missed moment" }).click();
  await panel.getByRole("heading", { level: 3, name: /Missed moment:/u }).waitFor();
  await panel.waitForTimeout(2_500);
  await shot(panel, "recovery-dark", ".recovery");
  axe.push(await runAxe(panel, "recovery-dark"));
  await theme(panel, "light");
  await shot(panel, "recovery-light", ".recovery");
  axe.push(await runAxe(panel, "recovery-light"));
  reflow.push(...(await checkReflow(panel, "recovery-light")));
  await panel.getByRole("button", { name: "Return to live captions" }).click();

  // Zoom emulation last: after it, Playwright's screenshot clip no longer matches the page scale.
  reflow.push(...(await checkReflow(panel, "active-light")));
  await panel.getByRole("button", { name: "Stop captions" }).click();
  await panel.getByRole("region", { name: "Session" }).getByText(/Stopped\./u).waitFor({ timeout: 10_000 });
  await panel.evaluate(() => window.scrollTo(0, 0));
  // Let the ≤ 150 ms button colour transitions finish; axe otherwise samples a mid-transition colour.
  await panel.waitForTimeout(500);
  axe.push(await runAxe(panel, "stopped-after-session-light"));
  reflow.push(...(await checkReflow(panel, "stopped-after-session-light")));
} finally {
  writeEvidence("axe-results.json", axe);
  writeEvidence("reflow-results.json", reflow);
  console.log(JSON.stringify({ shots, axe: axe.map((result) => ({ view: result.view, violations: result.violations.length, passes: result.passes })), reflow: reflow.map((result) => ({ view: result.view, zoom: result.zoom, cssWidth: result.cssViewportWidth, horizontalOverflow: result.horizontalOverflow, over: result.overflowingElements })) }, null, 2));
  await suite.close();
  await services.stop();
}
