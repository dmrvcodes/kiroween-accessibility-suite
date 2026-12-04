/**
 * Reader screenshots and axe scans for the visual redesign (Reader Task 10.a). Local only: the
 * built demo article (`apps/demo/dist`) is served from a static server on a free loopback port,
 * branded Chrome runs in a fresh temporary profile (`src/browser.ts`) with the unpacked
 * development builds (`pnpm build` first), and the Captions golden export
 * `fixtures/captions-export.kiro.json` is imported. No gateway and no hosted service is used.
 *
 *   VERIFICATION_DIR=docs/verification/2026-12-04-reader-redesign \
 *     pnpm --filter @accessibility/e2e exec node --experimental-strip-types scripts/reader-screenshots.ts
 *
 * Writes viewport screenshots under `screenshots/`, `*-200pct.png`/`*-400pct.png` (emulated zoom),
 * `axe-results.json` and `reflow-results.json`. Themes are switched through Reader's own Theme
 * preference.
 */
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { launchSuite } from "../src/browser.ts";
import { checkReflow, EVIDENCE_DIR, runAxe, writeEvidence, type AxeSummary, type ReflowResult } from "../src/evidence.ts";
import { ROOT } from "../src/services.ts";

const DIST = join(ROOT, "apps/demo/dist");
const TYPES: Readonly<Record<string, string>> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

function serveDemo(): Promise<{ server: Server; origin: string }> {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname)).replace(/^(\.\.[/\\])+/u, "");
    const file = join(DIST, path.endsWith("/") ? `${path}index.html` : path);
    if (!file.startsWith(DIST)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const body = readFileSync(file);
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

const { server, origin } = await serveDemo();
const suite = await launchSuite({ viewport: { width: 1280, height: 800 } });
const axe: AxeSummary[] = [];
const reflow: ReflowResult[] = [];
const shots: string[] = [];
const observations: Record<string, unknown> = {};

async function shot(page: Page, name: string, options: { readonly fullPage?: boolean } = {}): Promise<void> {
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(EVIDENCE_DIR, "screenshots", `${name}.png`), fullPage: options.fullPage === true });
  shots.push(`screenshots/${name}.png`);
}

async function setTheme(page: Page, theme: "light" | "dark" | "high-contrast"): Promise<void> {
  const summary = page.getByText("Reading preferences", { exact: true });
  const details = page.locator("details.reader-preferences");
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await summary.click();
  await page.getByRole("combobox", { name: "Theme" }).selectOption(theme);
  await summary.click();
  await page.waitForFunction((expected) => document.documentElement.getAttribute("data-theme") === expected, theme);
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** Where the player is relative to the window (it is in flow, never positioned over the text). */
async function playerPlacement(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const player = document.querySelector(".reader-player");
    if (player === null) return { present: false };
    const rect = player.getBoundingClientRect();
    return { position: getComputedStyle(player).position, top: Math.round(rect.top), bottom: Math.round(rect.bottom), windowHeight: window.innerHeight };
  });
}

try {
  // Reader opened directly in the fresh profile: the empty saved-documents view.
  const importer = await suite.context.newPage();
  await importer.goto(`chrome-extension://${suite.readerId}/reader.html`);
  await importer.getByRole("button", { name: "Import Captions transcript" }).waitFor();
  await importer.getByText(/No saved documents yet/u).waitFor();
  await shot(importer, "library-empty-light");
  axe.push(await runAxe(importer, "library-empty-light"));

  const demo = await suite.context.newPage();
  await demo.goto(`${origin}/article.html`);
  const opened = suite.context.waitForEvent("page", { predicate: (page) => page.url().includes(`chrome-extension://${suite.readerId}/reader.html`) });
  await suite.triggerAction(suite.readerId, demo);
  const reader = await opened;
  await reader.getByRole("heading", { level: 1, name: /^Reader:/u }).waitFor();
  const choice = reader.getByRole("button", { name: "Use whole article" });
  if (await choice.isVisible().catch(() => false)) await choice.click();
  await reader.getByRole("article").waitFor();
  observations.headingFocused = await reader.evaluate(() => document.activeElement?.tagName);
  observations.headingOutline = await reader.evaluate(() => {
    const h1 = document.querySelector("h1");
    return h1 === null ? null : { outlineStyle: getComputedStyle(h1).outlineStyle, textDecorationLine: getComputedStyle(h1).textDecorationLine };
  });

  // Light (default), with the heading focused as on open.
  await shot(reader, "article-light");
  axe.push(await runAxe(reader, "article-light"));
  observations.playerAtTop = await playerPlacement(reader);
  // Move to a block with Next block (active-block highlight), then scroll down.
  await reader.getByRole("button", { name: "Next block" }).click();
  await reader.getByRole("button", { name: "Next block" }).click();
  await reader.getByRole("button", { name: "Next block" }).click();
  await reader.evaluate(() => window.scrollTo(0, 700));
  await shot(reader, "article-light-scrolled");
  observations.playerScrolled = await playerPlacement(reader);
  axe.push(await runAxe(reader, "article-light-active-block"));

  // Preferences open.
  await reader.evaluate(() => window.scrollTo(0, 0));
  await reader.getByText("Reading preferences", { exact: true }).click();
  await shot(reader, "article-preferences-open");
  axe.push(await runAxe(reader, "article-preferences-open"));
  await reader.getByText("Reading preferences", { exact: true }).click();

  // Search results in the side column.
  await reader.getByRole("searchbox", { name: "Search text" }).fill("captions");
  await reader.getByRole("button", { name: "Search", exact: true }).click();
  await reader.getByRole("list", { name: "Search results" }).waitFor();
  await shot(reader, "article-search-light");
  axe.push(await runAxe(reader, "article-search-light"));

  await setTheme(reader, "dark");
  await shot(reader, "article-dark");
  axe.push(await runAxe(reader, "article-dark"));
  await reader.evaluate(() => window.scrollTo(0, 700));
  await shot(reader, "article-dark-scrolled");
  await setTheme(reader, "high-contrast");
  await shot(reader, "article-high-contrast");
  axe.push(await runAxe(reader, "article-high-contrast"));
  await setTheme(reader, "light");

  // Save, so the library lists a document.
  await reader.getByRole("button", { name: "Save document" }).click();
  await reader.waitForURL(/\?document=/u);
  await reader.getByText("Saved in Reader.").waitFor();
  await shot(reader, "article-saved-light");
  axe.push(await runAxe(reader, "article-saved-light"));
  reflow.push(...(await checkReflow(reader, "article-light")));

  // Saved documents with the saved article.
  await reader.getByRole("button", { name: "Saved documents" }).click();
  await reader.getByRole("list", { name: "Saved documents" }).waitFor();
  await shot(reader, "library-light");
  axe.push(await runAxe(reader, "library-light"));
  await reader.getByRole("button", { name: /^Delete/u }).first().click();
  await shot(reader, "library-delete-confirm-light");
  axe.push(await runAxe(reader, "library-delete-confirm-light"));
  await reader.getByRole("button", { name: "Cancel" }).click();
  reflow.push(...(await checkReflow(reader, "library-light")));

  // Import the Captions golden export in the directly opened Reader tab.
  await importer.bringToFront();
  await importer.locator('input[type="file"]').setInputFiles(join(ROOT, "fixtures/captions-export.kiro.json"));
  await importer.getByRole("region", { name: "Resume point" }).waitFor();
  await shot(importer, "import-resume-light");
  axe.push(await runAxe(importer, "import-resume-light"));
  await importer.getByRole("region", { name: "Resume point" }).getByRole("button", { name: /^Continue from/u }).click();
  observations.resumeFocus = await importer.evaluate(() => document.activeElement?.getAttribute("data-block-id"));
  await shot(importer, "import-resume-continued-light");
  axe.push(await runAxe(importer, "import-resume-continued-light"));
  await setTheme(importer, "dark");
  await shot(importer, "import-resume-dark");
  axe.push(await runAxe(importer, "import-resume-dark"));
  await setTheme(importer, "light");
  reflow.push(...(await checkReflow(importer, "import-resume-light")));
} finally {
  writeEvidence("axe-results.json", axe);
  writeEvidence("reflow-results.json", reflow);
  writeEvidence("observations.json", observations);
  console.log(
    JSON.stringify(
      {
        shots,
        observations,
        axe: axe.map((result) => ({ view: result.view, violations: result.violations, passes: result.passes })),
        reflow: reflow.map((result) => ({ view: result.view, zoom: result.zoom, cssWidth: result.cssViewportWidth, horizontalOverflow: result.horizontalOverflow, over: result.overflowingElements })),
      },
      null,
      2,
    ),
  );
  await suite.close();
  server.close();
}
