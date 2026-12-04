/**
 * Launches branded Google Chrome (Playwright `channel: "chrome"`) in a fresh temporary profile
 * and loads the unpacked Captions and Reader builds.
 *
 * Branded Chrome ignores `--load-extension` (since 137), so the builds are loaded with CDP
 * `Extensions.loadUnpacked`, which Chrome accepts only on a `--remote-debugging-pipe`
 * connection with `--enable-unsafe-extension-debugging`. Playwright already drives Chrome over
 * that pipe; `browser.newBrowserCDPSession()` gives a browser-level session on it.
 *
 * Connections to the same browser:
 * - the Playwright persistent context (pipe) for ordinary tabs and the extension service workers;
 * - the browser CDP session on the same pipe for `Extensions.*` (load, toolbar action);
 * - a second `connectOverCDP` connection on a loopback debugging port, because only that view
 *   lists the extension side panel as a page (the persistent context does not);
 * - a raw CDP socket (`RawCdp`) on that port for target listing and the offscreen document,
 *   which Playwright does not expose.
 *
 * `Extensions.triggerAction` runs the extension's toolbar action for a *tab* target, as a click
 * on the toolbar button would (it opens the side panel and grants activeTab). It is not a
 * physical click.
 */
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page, type Worker } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RawCdp } from "./cdp.ts";
import { ROOT } from "./services.ts";

export const CAPTIONS_BUILD = join(ROOT, "apps/captions/.output/chrome-mv3");
export const READER_BUILD = join(ROOT, "apps/reader/.output/chrome-mv3");

export interface Suite {
  readonly context: BrowserContext;
  readonly raw: RawCdp;
  readonly pipe: CDPSession;
  readonly captionsId: string;
  readonly readerId: string;
  captionsWorker: Worker;
  readonly browserVersion: string;
  readonly launchArgs: readonly string[];
  readonly profileDir: string;
  /** Runs an extension's toolbar action on the tab showing `page`. */
  triggerAction(extensionId: string, page: Page): Promise<void>;
  /** The Captions side panel page (through the CDP connection). */
  sidePanel(timeoutMs?: number): Promise<Page>;
  offscreenTargetId(): Promise<string | null>;
  /** Closes the browser. With `keepProfile`, the profile stays for a relaunch (browser restart). */
  close(options?: { readonly keepProfile?: boolean }): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function workerFor(context: BrowserContext, extensionId: string): Promise<Worker> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const worker = context.serviceWorkers().find((candidate) => candidate.url().startsWith(`chrome-extension://${extensionId}/`));
    if (worker !== undefined) return worker;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The service worker of extension ${extensionId} did not start.`);
}

export interface LaunchOptions {
  readonly viewport?: { width: number; height: number };
  /** Override the local build folders for a release candidate extracted from ZIPs. */
  readonly captionsBuild?: string;
  readonly readerBuild?: string;
  /** Reuse the profile of a previous launch (browser restart); a new temporary one otherwise. */
  readonly profileDir?: string;
}

export async function launchSuite(options: LaunchOptions = {}): Promise<Suite> {
  const captionsBuild = options.captionsBuild ?? CAPTIONS_BUILD;
  const readerBuild = options.readerBuild ?? READER_BUILD;
  for (const build of [captionsBuild, readerBuild]) {
    if (!existsSync(join(build, "manifest.json"))) throw new Error(`Missing build ${build}. Run \`pnpm build\` first.`);
  }
  const profileDir = options.profileDir ?? mkdtempSync(join(tmpdir(), "kiroween-e2e-profile-"));
  const port = await freePort();
  const launchArgs = [
    "--enable-unsafe-extension-debugging",
    `--remote-debugging-port=${port}`,
    "--autoplay-policy=no-user-gesture-required",
    "--no-first-run",
    "--no-default-browser-check",
    "--use-mock-keychain",
    "--disable-sync",
  ];
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless: false,
    viewport: options.viewport ?? { width: 1100, height: 800 },
    acceptDownloads: true,
    // Playwright disables extensions by default; the builds are loaded below instead.
    ignoreDefaultArgs: ["--disable-extensions"],
    args: launchArgs,
  });
  try {
    const browser = context.browser();
    if (browser === null) throw new Error("No browser handle for the persistent context.");
    const pipe = await browser.newBrowserCDPSession();
    const browserVersion = String((await pipe.send("Browser.getVersion")).product);
    const captionsId = (await pipe.send("Extensions.loadUnpacked", { path: captionsBuild })).id;
    const readerId = (await pipe.send("Extensions.loadUnpacked", { path: readerBuild })).id;
    const captionsWorker = await workerFor(context, captionsId);
    await workerFor(context, readerId);
    const raw = await RawCdp.connect(port);
    let cdpBrowser: Browser | null = null;

    // `Extensions.triggerAction` needs the *tab* target (not the page target). Tabs are matched
    // by URL, so tests keep one tab per URL when they trigger an action.
    const tabTargetFor = async (page: Page): Promise<string> => {
      const { targetInfos } = await pipe.send("Target.getTargets", { filter: [{ type: "tab" }] });
      const tabs = targetInfos.filter((tab) => tab.url === page.url());
      if (tabs.length !== 1 || tabs[0] === undefined) throw new Error(`Expected one tab for ${page.url()}, found ${tabs.length}.`);
      return tabs[0].targetId;
    };

    const suite: Suite = {
      context,
      raw,
      pipe,
      captionsId,
      readerId,
      captionsWorker,
      browserVersion,
      launchArgs,
      profileDir,
      triggerAction: async (extensionId, page) => {
        await page.bringToFront();
        const targetId = await tabTargetFor(page);
        await pipe.send("Extensions.triggerAction", { id: extensionId, targetId });
      },
      sidePanel: async (timeoutMs = 10_000) => {
        const deadline = Date.now() + timeoutMs;
        const url = `chrome-extension://${captionsId}/sidepanel.html`;
        while (Date.now() < deadline) {
          const targets = await raw.targets();
          if (targets.some((target) => target.type === "page" && target.url === url)) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        // A CDP connection lists the side panel only if it existed when the connection was made,
        // so connect again for each panel that is opened.
        if (cdpBrowser !== null) await cdpBrowser.close().catch(() => undefined);
        cdpBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        for (const ctx of cdpBrowser.contexts()) {
          const panel = ctx.pages().find((candidate) => candidate.url() === url);
          if (panel !== undefined) return panel;
        }
        throw new Error("The Captions side panel did not open.");
      },
      offscreenTargetId: async () => {
        const targets = await raw.targets();
        return targets.find((target) => target.url === `chrome-extension://${captionsId}/offscreen.html`)?.targetId ?? null;
      },
      close: async (closeOptions = {}) => {
        raw.close();
        if (cdpBrowser !== null) await cdpBrowser.close().catch(() => undefined);
        await context.close();
        if (closeOptions.keepProfile !== true) rmSync(profileDir, { recursive: true, force: true });
      },
    };
    return suite;
  } catch (error) {
    await context.close().catch(() => undefined);
    rmSync(profileDir, { recursive: true, force: true });
    throw error;
  }
}
