/**
 * Captions soak run (Task 14): one long capture of the looping demo video with the fake provider.
 *
 *   SOAK_MINUTES=20 VERIFICATION_DIR=docs/verification pnpm --filter @accessibility/e2e soak
 *
 * Samples once a minute: session status, finalized entries and gaps in the live log (the live
 * view is capped at 200 entries), gateway streams ended (a reconnect ends a stream), JS heap of the
 * offscreen document, the service worker and the side panel, and the tab-capture state. At the
 * end it exports the whole transcript through the panel, checks the saved blocks for duplicate
 * finals (repeated block IDs, repeated or overlapping caption ranges), then presses Stop and
 * times the cleanup. The result file is rewritten after every sample, so an interrupted run
 * still leaves its actual duration and data. Nothing is extrapolated.
 *
 * Driven, not a person: the panel is operated with Playwright clicks and typing (the keyboard
 * path is covered by the acceptance test); the toolbar action is CDP `Extensions.triggerAction`;
 * the video loops through a page script. CDP sessions stay attached to the service worker and
 * offscreen document, which keeps the service worker alive, so this run says nothing about
 * service-worker suspension.
 */
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { launchSuite, type Suite } from "../src/browser.ts";
import { writeEvidence } from "../src/evidence.ts";
import { DEMO_ORIGIN, redactGatewayLine, startServices, type Services } from "../src/services.ts";

const minutes = Number(process.env.SOAK_MINUTES ?? "20");
if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("SOAK_MINUTES must be a positive number.");
const fileName = `${new Date().toISOString().slice(0, 10)}-captions-soak${process.env.SOAK_RUN === undefined ? "" : `-${process.env.SOAK_RUN}`}.json`;

interface Sample {
  readonly minute: number;
  readonly elapsedSeconds: number;
  readonly status: string;
  readonly liveLogEntries: number;
  readonly liveLogGaps: number;
  /** Gateway streams that ended so far; more than 0 while active means a reconnect happened. */
  readonly gatewayStreamsEnded: number;
  readonly capture: readonly string[];
  readonly heapUsedMB: { readonly offscreen: number | null; readonly serviceWorker: number | null; readonly sidePanel: number | null };
}

const result: Record<string, unknown> = { plannedMinutes: minutes, startedAt: new Date().toISOString(), samples: [] as Sample[] };
const save = (): void => writeEvidence(fileName, result);

async function heapMB(suite: Suite, sessionId: string | null): Promise<number | null> {
  if (sessionId === null) return null;
  try {
    const usage = await suite.raw.send("Runtime.getHeapUsage", {}, sessionId);
    return Math.round((Number(usage.usedSize) / 1024 / 1024) * 100) / 100;
  } catch {
    return null;
  }
}

async function attachByUrl(suite: Suite, url: string): Promise<string | null> {
  const target = (await suite.raw.targets()).find((candidate) => candidate.url === url);
  if (target === undefined) return null;
  const sessionId = await suite.raw.attach(target.targetId);
  await suite.raw.send("Runtime.enable", {}, sessionId).catch(() => undefined);
  return sessionId;
}

async function statusText(panel: Page): Promise<string> {
  return (await panel.getByRole("region", { name: "Session" }).getByRole("status").first().textContent()) ?? "";
}

async function main(): Promise<void> {
  let services: Services | undefined;
  let suite: Suite | undefined;
  try {
    services = await startServices();
    suite = await launchSuite({ viewport: { width: 1280, height: 800 } });
    result.browser = suite.browserVersion;
    result.platform = `${process.platform} ${process.arch}`;
    result.node = process.version;
    const demo = await suite.context.newPage();
    await demo.goto(`${DEMO_ORIGIN}/`);
    await demo.evaluate(() => {
      const video = document.querySelector<HTMLVideoElement>("video[data-captions-demo-media]");
      if (video === null) throw new Error("no demo video");
      video.loop = true;
      return video.play();
    });
    await suite.triggerAction(suite.captionsId, demo);
    let panel = await suite.sidePanel();
    await panel.getByRole("textbox", { name: "Access code" }).fill(services.accessCode);
    await panel.getByRole("textbox", { name: "Access code" }).press("Enter");
    await panel.getByRole("region", { name: "Caption access" }).getByText(/Caption access is active until/u).waitFor();
    await panel.getByRole("checkbox", { name: /I understand that this tab's audio/u }).check();
    await panel.getByRole("button", { name: "Start captions" }).click();
    const startedAt = Date.now();
    await panel.getByRole("region", { name: "Session" }).getByText(/Active:/u).waitFor({ timeout: 10_000 });

    // Diagnostics: record when a Captions page or worker target goes away or crashes.
    const events: { at: string; elapsedSeconds: number; event: string }[] = [];
    result.events = events;
    const note = (event: string): void => {
      events.push({ at: new Date().toISOString(), elapsedSeconds: Math.round((Date.now() - startedAt) / 1000), event });
      save();
    };
    const known = new Map<string, string>();
    for (const target of await suite.raw.targets()) if (target.url.includes(suite.captionsId)) known.set(target.targetId, `${target.type} ${target.url.replace(/^chrome-extension:\/\/[a-p]+/u, "")}`);
    suite.raw.on("Target.targetDestroyed", (params) => {
      const what = known.get(String(params.targetId));
      if (what !== undefined) note(`target destroyed: ${what}`);
    });
    suite.raw.on("Target.targetCrashed", (params) => {
      const what = known.get(String(params.targetId));
      note(`target crashed: ${what ?? String(params.targetId)} (${String(params.status)})`);
    });
    suite.raw.on("Target.targetCreated", (params) => {
      const info = params.targetInfo as { targetId: string; type: string; url: string };
      if (info.url.includes(suite?.captionsId ?? "-")) known.set(info.targetId, `${info.type} ${info.url.replace(/^chrome-extension:\/\/[a-p]+/u, "")}`);
    });
    await suite.raw.send("Target.setDiscoverTargets", { discover: true });
    const watchPanel = (page: Page): void => {
      page.on("close", () => note("side panel page closed (Playwright)"));
      page.on("crash", () => note("side panel page crashed (Playwright)"));
    };
    watchPanel(panel);

    const offscreen = await attachByUrl(suite, `chrome-extension://${suite.captionsId}/offscreen.html`);
    const worker = await attachByUrl(suite, `chrome-extension://${suite.captionsId}/background.js`);
    const samples = result.samples as Sample[];
    const log = (): ReturnType<Page["locator"]> => panel.getByRole("log", { name: "Final captions" }).locator("li");
    for (let minute = 1; minute <= minutes; minute++) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, startedAt + minute * 60_000 - Date.now())));
      let entries: string[];
      try {
        entries = await log().allTextContents();
      } catch (error: unknown) {
        const targets = (await suite.raw.targets()).filter((target) => target.url.includes(suite?.captionsId ?? "-"));
        note(`side panel unreachable (${error instanceof Error ? error.message.slice(0, 120) : String(error)}); targets: ${targets.map((target) => `${target.type} ${target.url.replace(/^chrome-extension:\/\/[a-p]+/u, "")}`).join(", ")}`);
        // Reconnect to the panel if it still exists; otherwise reopen it with the toolbar action.
        try {
          panel = await suite.sidePanel(3_000);
          note("reconnected to the existing side panel page");
        } catch {
          await suite.triggerAction(suite.captionsId, demo);
          panel = await suite.sidePanel(10_000);
          note("side panel reopened with the toolbar action");
        }
        watchPanel(panel);
        entries = await log().allTextContents();
      }
      const capture = await suite.captionsWorker.evaluate("chrome.tabCapture.getCapturedTabs().then((tabs) => tabs.map((tab) => tab.status))");
      samples.push({
        minute,
        elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
        status: await statusText(panel),
        liveLogEntries: entries.length,
        liveLogGaps: entries.filter((text) => text.includes("Gap:")).length,
        gatewayStreamsEnded: services.gatewayLog.filter((line) => line.msg === "stream ended").length,
        capture: capture as string[],
        heapUsedMB: {
          offscreen: await heapMB(suite, offscreen),
          serviceWorker: await heapMB(suite, worker),
          sidePanel: await panel.evaluate(() => {
            const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
            return memory === undefined ? null : Math.round((memory.usedJSHeapSize / 1024 / 1024) * 100) / 100;
          }),
        },
      });
      result.actualCaptureSeconds = Math.round((Date.now() - startedAt) / 1000);
      save();
      process.stdout.write(`minute ${minute}: ${JSON.stringify(samples.at(-1))}\n`);
    }

    // Whole-transcript check through the real export path.
    const exportButton = panel.getByRole("button", { name: "Export transcript to Reader" });
    const download = panel.waitForEvent("download", { timeout: 20_000 });
    const exportedAtCaptureSeconds = (Date.now() - startedAt) / 1000;
    await exportButton.click();
    const file = await download;
    const bundle = JSON.parse(readFileSync(await file.path(), "utf8")) as {
      document: { blocks: { id: string; kind: string; text: string; source: { sourceType: string; startSeconds?: number; endSeconds?: number } }[] };
    };
    const blocks = bundle.document.blocks;
    const captions = blocks.filter((block) => block.kind === "caption");
    const ranges = captions.map((block) => `${block.source.sourceType}:${block.source.startSeconds}-${block.source.endSeconds}`);
    // Overlap is checked among captions on the capture clock only; media-mapped captions repeat
    // video times because the demo video loops.
    const captureCaptions = captions
      .filter((block) => block.source.sourceType === "transcript")
      .map((block) => [block.source.startSeconds ?? 0, block.source.endSeconds ?? 0] as const)
      .sort((a, b) => a[0] - b[0]);
    let overlaps = 0;
    for (let i = 1; i < captureCaptions.length; i++) {
      const previous = captureCaptions[i - 1];
      const current = captureCaptions[i];
      if (previous !== undefined && current !== undefined && current[0] < previous[1] - 1e-6) overlaps++;
    }
    // The fake provider cycles four different phrases, one final per 2 s of audio, so a
    // duplicated final shows up as two identical consecutive captions and as more captions than
    // the received audio allows.
    let consecutiveIdentical = 0;
    for (let i = 1; i < blocks.length; i++) {
      const previous = blocks[i - 1];
      const current = blocks[i];
      if (previous?.kind === "caption" && current?.kind === "caption" && previous.text === current.text) consecutiveIdentical++;
    }
    result.transcript = {
      exportedAtCaptureSeconds: Math.round(exportedAtCaptureSeconds),
      maxCaptionsFromAudio: Math.floor(exportedAtCaptureSeconds / 2),
      consecutiveIdenticalCaptions: consecutiveIdentical,
      blocks: blocks.length,
      captions: captions.length,
      gaps: blocks.length - captions.length,
      uniqueBlockIds: new Set(blocks.map((block) => block.id)).size,
      duplicateBlockIds: blocks.length - new Set(blocks.map((block) => block.id)).size,
      captionsOnCaptureClock: captureCaptions.length,
      repeatedCaptureRanges: captureCaptions.length - new Set(captureCaptions.map((range) => range.join("-"))).size,
      overlappingCaptureRanges: overlaps,
      mediaMappedCaptions: ranges.filter((range) => range.startsWith("media:")).length,
      exportBytes: Buffer.byteLength(JSON.stringify(bundle)),
    };
    save();

    // Stop and time the cleanup (20 ms polling).
    const linesBefore = services.gatewayLog.length;
    const pressed = Date.now();
    await panel.getByRole("button", { name: "Stop captions" }).click();
    const timings: Record<string, number> = {};
    while (Date.now() < pressed + 10_000 && Object.keys(timings).length < 4) {
      const elapsed = Date.now() - pressed;
      if (timings.panelStopped === undefined && (await statusText(panel)).includes("Stopped.")) timings.panelStopped = elapsed;
      if (timings.captureStopped === undefined) {
        const tabs = (await suite.captionsWorker.evaluate("chrome.tabCapture.getCapturedTabs()")) as { status: string }[];
        if (tabs.every((tab) => tab.status !== "active")) timings.captureStopped = elapsed;
      }
      if (timings.offscreenClosed === undefined) {
        const contexts = (await suite.captionsWorker.evaluate("chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })")) as unknown[];
        if (contexts.length === 0) timings.offscreenClosed = elapsed;
      }
      if (timings.gatewayStreamEnded === undefined) {
        const line = services.gatewayLog.slice(linesBefore).find((entry) => entry.msg === "stream ended");
        if (line !== undefined) timings.gatewayStreamEnded = line.at - pressed;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    result.stopCleanupMs = timings;
    result.gatewayLog = services.gatewayLog.map(redactGatewayLine);
    result.finishedAt = new Date().toISOString();
    save();
  } catch (error: unknown) {
    result.error = error instanceof Error ? error.message.slice(0, 500) : String(error);
    save();
    throw error;
  } finally {
    await suite?.close().catch(() => undefined);
    await services?.stop().catch(() => undefined);
  }
}

await main();
