/**
 * Captions MVP acceptance scenario plus the cross-application Reader import and the Reader
 * article flow, in branded Google Chrome with both unpacked builds (Captions Task 14, Reader Task 9).
 *
 * Real: tab capture, the offscreen AudioWorklet/WebSocket pipeline, the local gateway (fake
 * provider) and its credential exchange, side-panel rendering, IndexedDB, the download, Reader
 * extraction, import and Web Speech calls, and a browser restart on the same profile.
 * Driven through CDP rather than by a person: extensions are loaded with
 * `Extensions.loadUnpacked`; the toolbar action is `Extensions.triggerAction` on the tab (not a
 * physical click); keys are CDP `Input.dispatchKeyEvent` events (trusted input in the renderer).
 * Simulated or scripted: video play/pause/seek are page script calls (not clicks on the video
 * controls); the network outage is a TCP proxy stall then drop; the file picker is filled with
 * Playwright `setInputFiles` (the native dialog is not opened); zoom is CDP viewport emulation.
 * Evidence goes to `VERIFICATION_DIR` (default `e2e/test-results/evidence`, git-ignored).
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { launchSuite, type Suite } from "../src/browser.ts";
import { checkReflow, EVIDENCE_DIR, runAxe, writeEvidence, type AxeSummary, type ReflowResult } from "../src/evidence.ts";
import { focusedDescription, isFocused, keyboardLog, tabTo } from "../src/keyboard.ts";
import { DEMO_ORIGIN, redactGatewayLine, ROOT, startServices, type Services } from "../src/services.ts";

interface Observation {
  readonly step: string;
  readonly at: string;
  readonly mode: "real" | "simulated" | "scripted";
  readonly observed: unknown;
}

const observations: Observation[] = [];
const axeResults: AxeSummary[] = [];
const reflow: ReflowResult[] = [];
const demoPageEvents: { at: string; event: string }[] = [];
const PAGE_SIZE = { width: 1280, height: 800 };

function observe(step: string, mode: Observation["mode"], observed: unknown): void {
  observations.push({ step, at: new Date().toISOString(), mode, observed });
}

async function statusText(panel: Page): Promise<string> {
  return (await panel.getByRole("region", { name: "Session" }).getByRole("status").first().textContent()) ?? "";
}

async function finalTexts(panel: Page): Promise<string[]> {
  return panel.getByRole("log", { name: "Final captions" }).locator("li").allTextContents();
}

/** Opens a closed side-panel disclosure (e.g. "Saved transcripts") with Tab and Enter, as a keyboard user would. */
async function openDisclosure(panel: Page, name: string): Promise<void> {
  const summary = panel.getByRole("region", { name }).locator("summary");
  if (await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)) return;
  await tabTo(panel, summary, `${name} (disclosure)`, { max: 300 });
  await panel.keyboard.press("Enter");
  await expect.poll(() => summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)).toBe(true);
}

async function serviceWorkerEval<T>(suite: Suite, expression: string): Promise<T> {
  return suite.captionsWorker.evaluate(expression) as Promise<T>;
}

let services: Services;
let suite: Suite;

test.beforeAll(async () => {
  services = await startServices();
  suite = await launchSuite({ viewport: PAGE_SIZE });
});

test.afterAll(async () => {
  writeEvidence("e2e-observations.json", {
    browser: suite?.browserVersion,
    platform: `${process.platform} ${process.arch}`,
    node: process.version,
    observations,
    demoPageEvents,
    keyboard: keyboardLog,
    gatewayLog: services?.gatewayLog.map(redactGatewayLine),
  });
  writeEvidence("axe-results.json", axeResults);
  writeEvidence("reflow-results.json", reflow);
  await suite?.close();
  await services?.stop();
});

test("Captions acceptance scenario, export to Reader and Reader article flow", async () => {
  test.setTimeout(5 * 60_000);
  let context = suite.context;
  const restartBrowser = async (): Promise<void> => {
    const { profileDir, captionsId, readerId } = suite;
    await suite.close({ keepProfile: true });
    suite = await launchSuite({ viewport: PAGE_SIZE, profileDir });
    context = suite.context;
    expect([suite.captionsId, suite.readerId]).toEqual([captionsId, readerId]);
  };
  observe("environment", "real", {
    browser: suite.browserVersion,
    launch: "Playwright channel 'chrome' (branded Google Chrome) over --remote-debugging-pipe, fresh temporary profile",
    extraArgs: suite.launchArgs.map((arg) => arg.replace(/=\d+$/u, "=<port>")),
    extensionLoading: "CDP Extensions.loadUnpacked on the pipe",
    captionsId: suite.captionsId,
    readerId: suite.readerId,
    evidenceDir: EVIDENCE_DIR.replace(ROOT, "<repo>"),
  });

  // ---------------------------------------------------------------- demo page and toolbar action
  let demo = await context.newPage();
  // Diagnostics: a demo-page navigation or reload detaches the Captions media observer.
  const watchDemo = (page: Page): void => {
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) demoPageEvents.push({ at: new Date().toISOString(), event: `navigated ${frame.url()}` });
    });
    page.on("console", (message) => {
      if (/vite|reload/iu.test(message.text())) demoPageEvents.push({ at: new Date().toISOString(), event: `console ${message.text().slice(0, 120)}` });
    });
  };
  watchDemo(demo);
  await demo.goto(`${DEMO_ORIGIN}/`);
  await demo.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>("video[data-captions-demo-media]");
    if (video === null) throw new Error("no demo video");
    video.loop = true;
    return video.play();
  });
  observe("demo video playing", "scripted", await demo.evaluate(() => ({ paused: document.querySelector("video")?.paused, t: document.querySelector("video")?.currentTime })));

  await suite.triggerAction(suite.captionsId, demo);
  let panel = await suite.sidePanel();
  // Diagnostics: first time the panel says the demo video page went away.
  let detachedTextSeenAt: string | null = null;
  const detachWatch = setInterval(() => {
    if (detachedTextSeenAt !== null) return;
    panel.getByText("the demo video page was closed or changed").count().then(
      (count) => {
        if (count > 0 && detachedTextSeenAt === null) detachedTextSeenAt = new Date().toISOString();
      },
      () => undefined,
    );
  }, 500);
  const heading = panel.getByRole("heading", { level: 1, name: "Captions" });
  await expect(heading).toBeVisible();
  await expect.poll(() => isFocused(heading)).toBe(true);
  observe("toolbar action opened side panel; initial focus", "simulated", { focus: await focusedDescription(panel), via: "Extensions.triggerAction" });
  axeResults.push(await runAxe(panel, "captions-stopped"));

  // ---------------------------------------------------------------- access code, consent, Start (keyboard)
  await test.step("unlock with the access code (keyboard)", async () => {
    const field = panel.getByRole("textbox", { name: "Access code" });
    await tabTo(panel, field, "Access code");
    await panel.keyboard.type(services.accessCode);
    await panel.keyboard.press("Enter");
    await expect(panel.getByRole("region", { name: "Caption access" }).getByRole("status")).toContainText("Caption access is active until");
    observe("access unlocked", "real", { focusAfterUnlock: await focusedDescription(panel) });
  });

  let startPressedAt = 0;
  await test.step("consent and Start (keyboard)", async () => {
    const consent = panel.getByRole("checkbox", { name: /I understand that this tab's audio/u });
    await tabTo(panel, consent, "Consent checkbox");
    await panel.keyboard.press("Space");
    await expect(consent).toBeChecked();
    const start = panel.getByRole("button", { name: "Start captions" });
    await tabTo(panel, start, "Start captions");
    startPressedAt = Date.now();
    await panel.keyboard.press("Enter");
    await expect.poll(() => statusText(panel), { timeout: 10_000 }).toContain("Active:");
    observe("Start → Active", "real", { msFromEnter: Date.now() - startPressedAt, focus: await focusedDescription(panel) });
    const captured = await serviceWorkerEval<{ status: string }[]>(suite, "chrome.tabCapture.getCapturedTabs()");
    observe("tabCapture.getCapturedTabs while active", "real", captured.map((entry) => entry.status));
    expect(captured.some((entry) => entry.status === "active")).toBe(true);
  });

  await test.step("provisional text becomes final", async () => {
    const interim = panel.locator(".interim").first();
    await expect(interim).toBeVisible({ timeout: 10_000 });
    const provisional = { text: await interim.textContent(), msFromStart: Date.now() - startPressedAt };
    await expect.poll(async () => (await finalTexts(panel)).length, { timeout: 10_000 }).toBeGreaterThan(0);
    const finals = await finalTexts(panel);
    observe("provisional then final", "real", {
      provisional,
      firstFinal: finals[0],
      msFromStart: Date.now() - startPressedAt,
      provisionalStyle: await interim.evaluate((el) => getComputedStyle(el).fontStyle).catch(() => "gone"),
    });
    expect(provisional.text).toContain("Provisional:");
    // The focus stays where the user left it while captions update.
    expect(await focusedDescription(panel)).toContain("Start captions");
  });

  await test.step("offscreen audio graph keeps the tab audible", async () => {
    const target = await suite.offscreenTargetId();
    expect(target).not.toBeNull();
    const session = await suite.raw.attach(target as string);
    // Runtime.queryObjects needs a prototype handle; check the AudioContext state through it.
    const proto = await suite.raw.send("Runtime.evaluate", { expression: "AudioContext.prototype" }, session);
    const objects = await suite.raw.send("Runtime.queryObjects", { prototypeObjectId: (proto.result as { objectId: string }).objectId }, session);
    const states = await suite.raw.send(
      "Runtime.callFunctionOn",
      {
        objectId: (objects.objects as { objectId: string }).objectId,
        functionDeclaration: "function () { return this.map((c) => ({ state: c.state, sampleRate: c.sampleRate, destinationChannels: c.destination.channelCount })); }",
        returnByValue: true,
      },
      session,
    );
    const contexts = (states.result as { value: { state: string }[] }).value;
    observe("offscreen AudioContext (playback branch to destination)", "real", contexts);
    expect(contexts.some((c) => c.state === "running")).toBe(true);
    await suite.raw.send("Target.detachFromTarget", { sessionId: session });
  });

  axeResults.push(await runAxe(panel, "captions-active"));

  await test.step("media mapping: final captions offer video navigation", async () => {
    await expect.poll(async () => (await finalTexts(panel)).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    const goButtons = panel.getByRole("log", { name: "Final captions" }).getByRole("button", { name: /in video/u });
    await expect(goButtons.first()).toBeVisible();
    const names = await goButtons.allTextContents();
    observe("source navigation controls", "real", { names: names.slice(0, 5) });
  });

  await test.step("network stall and drop → reconnecting → gap", async () => {
    const statuses = new Set<string>();
    const watcher = setInterval(() => {
      statusText(panel).then((text) => statuses.add(text), () => undefined);
    }, 100);
    await services.stallAndDrop(6_000);
    await expect.poll(() => statusText(panel), { timeout: 25_000 }).toContain("Active:");
    await expect(panel.getByRole("log", { name: "Final captions" }).locator("li", { hasText: "Gap:" }).first()).toBeVisible({ timeout: 25_000 });
    clearInterval(watcher);
    const gaps = await panel.getByRole("log", { name: "Final captions" }).locator("li", { hasText: "Gap:" }).allTextContents();
    observe("stall 6 s then drop (TCP proxy)", "simulated", { statusesSeen: [...statuses], gaps });
    expect([...statuses].some((text) => text.includes("Reconnecting"))).toBe(true);
  });

  let exportedJson = "";
  let selectedLabel = "";
  await test.step("recover missed moment, newer count, focus and scroll stability", async () => {
    await expect.poll(async () => (await finalTexts(panel)).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(6);
    const recover = panel.getByRole("button", { name: "Recover missed moment" });
    await tabTo(panel, recover, "Recover missed moment");
    await panel.keyboard.press("Enter");
    const recoveryHeading = panel.getByRole("heading", { level: 3, name: /Missed moment:/u });
    await expect.poll(() => isFocused(recoveryHeading)).toBe(true);
    const list = panel.locator(".recovery-list > li");
    const before = await list.allTextContents();
    // Recover scrolls the heading to the top (smoothly unless motion is reduced). That scroll is
    // the user's own action. Wait until it has reached its end (heading at the top, or the page
    // cannot scroll further) and stayed there, then sample the on-screen position of the
    // recovery content every 250 ms while new results arrive.
    // What C-13 requires is that the recovery content does not move for the user. `scrollY` alone
    // is not that measure: the provisional caption above the view changes height, and Chrome's
    // scroll anchoring then adjusts `scrollY` to keep the content in place (observed: +10 px
    // `scrollY` with the heading moving 0.25 px). Earlier runs that compared `scrollY` failed on
    // exactly that, and the first one also sampled before a smooth scroll had started.
    type Position = { y: number; headingTop: number; firstEntryTop: number; atEnd: boolean };
    const position = (): Promise<Position> =>
      panel.evaluate(() => ({
        y: window.scrollY,
        headingTop: document.querySelector(".recovery h3")?.getBoundingClientRect().top ?? Number.NaN,
        firstEntryTop: document.querySelector(".recovery-list > li")?.getBoundingClientRect().top ?? Number.NaN,
        atEnd: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
      }));
    const scrollStartedAt = Date.now();
    const scrollTrace: Position[] = [];
    for (;;) {
      const now = await position();
      if (scrollTrace.length === 0 || JSON.stringify(scrollTrace.at(-1)) !== JSON.stringify(now)) scrollTrace.push(now);
      if (now.atEnd || Math.abs(now.headingTop) < 2) break;
      if (Date.now() - scrollStartedAt > 10_000) {
        observe("recovery scroll did not reach the heading", "real", { viewport: await panel.evaluate(() => [window.innerWidth, window.innerHeight, document.documentElement.scrollHeight]), scrollTrace: scrollTrace.slice(-10) });
        throw new Error(`Recovery heading did not scroll to the top within 10 s: ${JSON.stringify(scrollTrace.slice(-3))}`);
      }
      await panel.waitForTimeout(100);
    }
    let settled = await position();
    for (let i = 0; i < 20; i++) {
      await panel.waitForTimeout(500);
      const next = await position();
      if (Math.abs(next.headingTop - settled.headingTop) < 1 && next.y === settled.y) break;
      settled = next;
    }
    const scrollToHeadingMs = Date.now() - scrollStartedAt;
    const countRegion = panel.locator(".recovery").getByRole("status").first();
    const countFirst = (await countRegion.textContent()) ?? "";
    const interimAtOpen = await panel.evaluate(() => document.querySelectorAll(".interim").length);
    const samples: Position[] = [];
    const sampleUntil = Date.now() + 7_000;
    while (Date.now() < sampleUntil) {
      samples.push(await position());
      await panel.waitForTimeout(250);
    }
    const countLater = (await countRegion.textContent()) ?? "";
    const after = await list.allTextContents();
    const interimWhileOpen = await panel.locator(".interim").count();
    const drift = (key: "headingTop" | "firstEntryTop"): number => Math.max(...samples.map((sample) => Math.abs(sample[key] - settled[key])));
    const movement = {
      samples: samples.length,
      maxHeadingMovePx: drift("headingTop"),
      maxFirstEntryMovePx: drift("firstEntryTop"),
      scrollYValues: [...new Set(samples.map((sample) => sample.y))],
    };
    observe("recovery window", "real", {
      heading: await recoveryHeading.textContent(),
      entries: before,
      gapsInWindow: before.filter((text) => text.includes("Gap:")).length,
      countFirst,
      countLater,
      listUnchanged: JSON.stringify(before) === JSON.stringify(after),
      scrollToHeadingMs,
      settled,
      movementWhileOpen: movement,
      focusAfter: await focusedDescription(panel),
      provisionalVisibleAtOpen: interimAtOpen,
      provisionalVisibleAtEnd: interimWhileOpen,
    });
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((text) => text.includes("Gap:"))).toBe(true);
    expect(after).toEqual(before);
    expect(movement.maxHeadingMovePx).toBeLessThan(1);
    expect(movement.maxFirstEntryMovePx).toBeLessThan(1);
    expect(await isFocused(recoveryHeading)).toBe(true);
    const countOf = (text: string): number => Number(/(\d+) newer/u.exec(text)?.[1] ?? "0");
    expect(countOf(countLater)).toBeGreaterThan(countOf(countFirst));
    axeResults.push(await runAxe(panel, "captions-recovery"));
    reflow.push(...(await checkReflow(panel, "captions-recovery")));

    // Select the second caption with the keyboard (Tab into the radio group, arrow to the next).
    const radios = panel.locator(".recovery").getByRole("radio");
    await tabTo(panel, radios.first(), "First recovery caption (radio)");
    await panel.keyboard.press("Space");
    await panel.keyboard.press("ArrowDown");
    const checked = panel.locator(".recovery").getByRole("radio", { checked: true });
    await expect(checked).toHaveCount(1);
    selectedLabel = (await panel.locator(`label[for="${await checked.getAttribute("id")}"]`).textContent()) ?? "";
    observe("selected recovery caption", "real", { selectedLabel });

    const firstMapped = panel.locator(".recovery").getByRole("button", { name: /Go to first mapped caption|Go to video time/u });
    if ((await firstMapped.count()) > 0) {
      const name = (await firstMapped.first().textContent()) ?? "";
      const disabled = (await firstMapped.first().getAttribute("aria-disabled")) === "true";
      if (!disabled) {
        await tabTo(panel, firstMapped.first(), "Go to first mapped caption", { backwards: true });
        await panel.keyboard.press("Enter");
        await panel.waitForTimeout(1_000);
      }
      observe("recovery: first mapped caption action", "real", {
        name,
        disabled,
        videoTimeAfter: await demo.evaluate(() => document.querySelector("video")?.currentTime),
        status: await panel.locator(".recovery .controls").getByRole("status").textContent().catch(() => null),
      });
    }

    // Export the selected moment. Capture the real download; fall back to the Blob text.
    await panel.evaluate(() => {
      const original = URL.createObjectURL.bind(URL);
      const store = window as unknown as { __lastExport?: Promise<string> };
      URL.createObjectURL = (object: Blob | MediaSource) => {
        if (object instanceof Blob) store.__lastExport = object.text();
        return original(object);
      };
    });
    const exportButton = panel.getByRole("button", { name: "Export selected moment to Reader" });
    await tabTo(panel, exportButton, "Export selected moment to Reader");
    const download = panel.waitForEvent("download", { timeout: 10_000 }).catch(() => null);
    await panel.keyboard.press("Enter");
    const saved = await download;
    const blobText = await panel.waitForFunction(() => (window as unknown as { __lastExport?: Promise<string> }).__lastExport, undefined, { timeout: 10_000 }).then((handle) => handle.jsonValue());
    let downloadInfo: unknown = "no download event on the side panel page";
    if (saved !== null) {
      const path = await saved.path();
      const fileText = readFileSync(path, "utf8");
      downloadInfo = { suggestedFilename: saved.suggestedFilename(), bytes: Buffer.byteLength(fileText), sameAsBlob: fileText === blobText };
      exportedJson = fileText;
    } else {
      exportedJson = String(blobText);
    }
    const bundle = JSON.parse(exportedJson) as { sourceApp: string; resumeTarget?: { blockId: string }; document: { blocks: { id: string; kind: string; text: string; source: { sourceType: string; startSeconds?: number; endSeconds?: number } }[] } };
    writeEvidence("captions-export-from-e2e.kiro.json", bundle);
    observe("export selected moment", saved === null ? "simulated" : "real", {
      download: downloadInfo,
      notice: await panel.locator(".recovery").getByRole("status").allTextContents(),
      sourceApp: bundle.sourceApp,
      resumeTarget: bundle.resumeTarget,
      blocks: bundle.document.blocks.length,
      kinds: [...new Set(bundle.document.blocks.map((block) => block.kind))],
      sourceTypes: [...new Set(bundle.document.blocks.map((block) => block.source.sourceType))],
      containsProvisionalLabel: exportedJson.includes("Provisional"),
      containsCredential: exportedJson.includes("sc1.") || exportedJson.includes(services.accessCode),
    });
    expect(bundle.sourceApp).toBe("captions");
    expect(bundle.resumeTarget?.blockId).toBeTruthy();
    expect(exportedJson.includes(services.accessCode)).toBe(false);

    const back = panel.getByRole("button", { name: "Return to live captions" });
    await tabTo(panel, back, "Return to live captions", { backwards: true });
    await panel.keyboard.press("Enter");
    await expect.poll(() => isFocused(panel.getByRole("button", { name: "Recover missed moment" }))).toBe(true);
    observe("return to live captions", "real", { focus: await focusedDescription(panel), finals: (await finalTexts(panel)).length });
  });

  await test.step("pause and seek the video: affected captions explain why navigation is off", async () => {
    await demo.evaluate(() => document.querySelector("video")?.pause());
    await panel.waitForTimeout(3_000);
    await demo.evaluate(() => {
      const video = document.querySelector("video");
      if (video === null) return;
      video.currentTime = 20;
      return video.play();
    });
    await panel.waitForTimeout(5_000);
    const log = panel.getByRole("log", { name: "Final captions" });
    const disabled = log.locator('button[aria-disabled="true"]');
    const reasons = await panel.locator("[id$='-reason'], .hint").allTextContents();
    observe("pause 3 s and seek to 0:20", "scripted", {
      disabledNavigationButtons: await disabled.count(),
      enabledNavigationButtons: await log.locator('button:not([aria-disabled="true"])', { hasText: "in video" }).count(),
      sampleReasons: [...new Set(reasons)].filter((text) => text.includes("video")).slice(0, 4),
    });
    expect(await disabled.count()).toBeGreaterThan(0);

    // Return to a mapped moment from the live log (keyboard).
    const enabled = log.getByRole("button", { name: /^Go to \d+:\d\d in video$/u }).last();
    observe("media observer detach text first seen", "real", { detachedTextSeenAt });
    clearInterval(detachWatch);
    const name = (await enabled.textContent({ timeout: 10_000 })) ?? "";
    await tabTo(panel, enabled, "Go to m:ss in video (live log)", { max: 200 });
    await panel.keyboard.press("Enter");
    await panel.waitForTimeout(1_000);
    const target = Number(/(\d+):(\d\d)/u.exec(name)?.slice(1).reduce((m, s) => String(Number(m) * 60 + Number(s))) ?? "NaN");
    const time = await demo.evaluate(() => document.querySelector("video")?.currentTime ?? NaN);
    observe("navigate video from final caption", "real", { name, targetSeconds: target, videoTimeAfter: time, focus: await focusedDescription(panel) });
    expect(Math.abs(time - target)).toBeLessThan(2.5);
  });

  await test.step("saved transcript: open, search, go to result, bookmark", async () => {
    const library = panel.getByRole("region", { name: "Saved transcripts" });
    // Saved transcripts is a disclosure that starts closed (Task 15.d).
    await openDisclosure(panel, "Saved transcripts");
    const open = library.getByRole("button", { name: /Open transcript/u }).first();
    await tabTo(panel, open, "Open transcript", { max: 300 });
    await panel.keyboard.press("Enter");
    const transcriptHeading = panel.getByRole("heading", { name: /^Transcript:/u });
    await expect(transcriptHeading).toBeVisible();
    await expect.poll(() => isFocused(transcriptHeading)).toBe(true);
    writeEvidence("aria-captions-saved-transcript.yml", await library.ariaSnapshot());
    const search = library.getByRole("searchbox").or(library.getByRole("search").getByRole("textbox")).first();
    await tabTo(panel, search, "Search this transcript");
    await panel.keyboard.type("lesson");
    await panel.keyboard.press("Enter");
    const searchStatus = library.getByRole("search").locator("..").getByRole("status").first();
    await expect.poll(async () => (await library.getByRole("status").allTextContents()).join(" ")).toMatch(/result/u);
    const statuses = await library.getByRole("status").allTextContents();
    void searchStatus;
    const results = library.getByRole("list", { name: /results/iu }).getByRole("button");
    const resultCount = await results.count();
    observe("search 'lesson'", "real", { statuses: statuses.filter((text) => text.length > 0), resultButtons: resultCount, focus: await focusedDescription(panel) });
    expect(resultCount).toBeGreaterThan(0);
    await tabTo(panel, results.first(), "First search result");
    await panel.keyboard.press("Enter");
    observe("activate search result", "real", { focus: await focusedDescription(panel) });
    axeResults.push(await runAxe(panel, "captions-saved-transcript"));

    const bookmark = library.getByRole("button", { name: /^Bookmark caption at/u }).first();
    await tabTo(panel, bookmark, "Bookmark caption", { max: 200 });
    await panel.keyboard.press("Enter");
    await panel.keyboard.type("E2E bookmark");
    await panel.keyboard.press("Enter");
    await expect(library.getByText("Bookmarked: E2E bookmark").first()).toBeVisible();
    observe("bookmark finalized caption", "real", { statuses: (await library.getByRole("status").allTextContents()).filter(Boolean), focus: await focusedDescription(panel) });
  });

  await test.step("Stop releases capture, offscreen document and gateway stream", async () => {
    const stop = panel.getByRole("button", { name: "Stop captions" });
    await tabTo(panel, stop, "Stop captions", { max: 400, backwards: true });
    const linesBefore = services.gatewayLog.length;
    const pressed = Date.now();
    await panel.keyboard.press("Enter");
    const timings: Record<string, number> = {};
    const deadline = pressed + 10_000;
    while (Date.now() < deadline && Object.keys(timings).length < 4) {
      const elapsed = Date.now() - pressed;
      if (timings.panelStopped === undefined && (await statusText(panel)).includes("Stopped.")) timings.panelStopped = elapsed;
      if (timings.captureStopped === undefined) {
        const captured = await serviceWorkerEval<{ status: string }[]>(suite, "chrome.tabCapture.getCapturedTabs()");
        if (captured.every((entry) => entry.status !== "active")) timings.captureStopped = elapsed;
      }
      if (timings.offscreenClosed === undefined) {
        const contexts = await serviceWorkerEval<unknown[]>(suite, "chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })");
        if (contexts.length === 0) timings.offscreenClosed = elapsed;
      }
      if (timings.gatewayStreamEnded === undefined) {
        const line = services.gatewayLog.slice(linesBefore).find((entry) => entry.msg === "stream ended");
        if (line !== undefined) timings.gatewayStreamEnded = line.at - pressed;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const ended = services.gatewayLog.slice(linesBefore).find((entry) => entry.msg === "stream ended");
    observe("Stop cleanup (ms after Enter; 20 ms polling)", "real", {
      timings,
      gatewayEnd: ended?.end,
      gatewayCounts: ended === undefined ? null : { frames: ended.frames, transcriptEvents: ended.transcriptEvents, streamMs: ended.streamMs },
      offscreenTarget: await suite.offscreenTargetId(),
    });
    expect(timings.panelStopped).toBeDefined();
    expect(timings.captureStopped).toBeDefined();
    expect(timings.offscreenClosed).toBeDefined();
    expect(ended?.end).toBe("client_stop");
    expect(Math.max(...Object.values(timings))).toBeLessThanOrEqual(2_000);
  });

  await test.step("zoom reflow: side panel at 200% and 400%", async () => {
    reflow.push(...(await checkReflow(panel, "captions-panel")));
  });

  await test.step("restart the browser (same profile) and reopen the saved transcript with its bookmark", async () => {
    // `chrome.runtime.reload()` unloads an extension that was loaded with CDP
    // `Extensions.loadUnpacked` in branded Chrome and it does not come back (observed while
    // writing this test), so the restart is a full browser restart on the same profile, with
    // the same unpacked builds loaded again (same extension IDs, same storage).
    await restartBrowser();
    demo = await context.newPage();
    watchDemo(demo);
    await demo.goto(`${DEMO_ORIGIN}/`);
    await suite.triggerAction(suite.captionsId, demo);
    panel = await suite.sidePanel();
    const library = panel.getByRole("region", { name: "Saved transcripts" });
    await openDisclosure(panel, "Saved transcripts");
    const open = library.getByRole("button", { name: /Open transcript/u }).first();
    await expect(open).toBeVisible();
    await tabTo(panel, open, "Open transcript (after restart)", { max: 300 });
    await panel.keyboard.press("Enter");
    await expect(library.getByText("Bookmarked: E2E bookmark").first()).toBeVisible();
    observe("after browser restart: saved transcript and bookmark", "real", {
      sameExtensionIds: true,
      summary: (await library.locator("li").first().textContent())?.slice(0, 200),
      bookmarkVisible: true,
    });
  });

  // ---------------------------------------------------------------- Reader: import the export
  await test.step("Reader imports the downloaded Captions file and resumes from the selection", async () => {
    const reader = await context.newPage();
    await reader.goto(`chrome-extension://${suite.readerId}/reader.html`);
    await expect(reader.getByRole("button", { name: "Import Captions transcript" }).first()).toBeVisible();
    axeResults.push(await runAxe(reader, "reader-library-empty"));
    const importButton = reader.getByRole("button", { name: "Import Captions transcript" }).first();
    await tabTo(reader, importButton, "Import Captions transcript");
    // The native picker is not driven; the file goes into the same <input type=file>.
    await reader.locator('input[type="file"]').setInputFiles({ name: "captions-export.kiro.json", mimeType: "application/json", buffer: Buffer.from(exportedJson, "utf8") });
    const h1 = reader.getByRole("heading", { level: 1, name: /^Reader: Captions/u });
    await expect(h1).toBeVisible();
    await expect.poll(() => isFocused(h1)).toBe(true);
    const bundle = JSON.parse(exportedJson) as { resumeTarget: { blockId: string }; document: { blocks: { id: string; source: { startSeconds?: number } }[] } };
    const rendered = await reader.locator("[data-block-id]").evaluateAll((elements) => elements.map((el) => el.getAttribute("data-block-id")));
    const times = await reader.locator("[data-block-id] time").allTextContents();
    observe("Reader import", "simulated", {
      via: "setInputFiles on the import input (native dialog not shown)",
      url: reader.url(),
      renderedBlocks: rendered.length,
      exportedBlocks: bundle.document.blocks.length,
      sameIdsAndOrder: JSON.stringify(rendered) === JSON.stringify(bundle.document.blocks.map((block) => block.id)),
      firstTimes: times.slice(0, 6),
    });
    expect(new Set(rendered)).toEqual(new Set(bundle.document.blocks.map((block) => block.id)));
    axeResults.push(await runAxe(reader, "reader-imported-transcript"));

    const resume = reader.getByRole("region", { name: "Resume point" }).getByRole("button", { name: /^Continue from/u });
    await expect(resume).toBeVisible();
    await tabTo(reader, resume, "Continue from … (Reader resume)");
    await reader.keyboard.press("Enter");
    const focusedBlock = await reader.evaluate(() => document.activeElement?.getAttribute("data-block-id"));
    observe("Reader resume action", "real", { name: await resume.textContent(), focusedBlock, resumeTarget: bundle.resumeTarget.blockId, selectedInCaptions: selectedLabel });
    expect(focusedBlock).toBe(bundle.resumeTarget.blockId);
    axeResults.push(await runAxe(reader, "reader-resume"));

    const state = reader.locator("#reader-speech-state");
    // Voices load asynchronously; give the browser up to 5 s before reading the list.
    await reader
      .waitForFunction(() => speechSynthesis.getVoices().length > 0, undefined, { timeout: 5_000 })
      .catch(() => undefined);
    const voices = await reader.evaluate(() => {
      const all = speechSynthesis.getVoices();
      return { total: all.length, local: all.filter((voice) => voice.localService).length, english: all.filter((voice) => voice.lang.startsWith("en")).length };
    });
    const stateBefore = await state.textContent();
    const play = reader.getByRole("button", { name: "Play" });
    await tabTo(reader, play, "Read aloud: Play");
    await reader.keyboard.press("Enter");
    const statesSeen: string[] = [];
    const sampleUntil = Date.now() + 3_000;
    while (Date.now() < sampleUntil) {
      const text = (await state.textContent()) ?? "";
      if (statesSeen.at(-1) !== text) statesSeen.push(text);
      await reader.waitForTimeout(100);
    }
    const speaking = {
      statesSeen,
      current: await reader.locator('[aria-current="true"]').first().getAttribute("data-block-id", { timeout: 1_000 }).catch(() => null),
      alerts: (await reader.getByRole("alert").allTextContents()).filter((text) => text.length > 0),
      speechSynthesisSpeaking: await reader.evaluate(() => speechSynthesis.speaking),
    };
    const stop = reader.getByRole("button", { name: "Stop" });
    await tabTo(reader, stop, "Read aloud: Stop");
    await reader.keyboard.press("Enter");
    const afterStop = await state.textContent();
    observe("Reader Play / Stop (controller state only; audio output not checked)", "real", { voices, stateBefore, speaking, afterStop });
    expect(statesSeen.some((text) => text !== stateBefore)).toBe(true);
    reflow.push(...(await checkReflow(reader, "reader-transcript")));
    await reader.close();
  });

  // ---------------------------------------------------------------- Reader: article flow
  await test.step("Reader article flow: extract, preferences, save, reload, bookmark", async () => {
    await demo.goto(`${DEMO_ORIGIN}/article.html`);
    const opened = context.waitForEvent("page", { predicate: (page) => page.url().includes(`chrome-extension://${suite.readerId}/reader.html`) });
    await suite.triggerAction(suite.readerId, demo);
    let reader = await opened;
    const h1 = reader.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("Reader:");
    const choice = reader.getByRole("button", { name: "Use whole article" });
    const choiceShown = await choice.isVisible().catch(() => false);
    if (choiceShown) {
      await tabTo(reader, choice, "Use whole article");
      await reader.keyboard.press("Enter");
    }
    const body = (await reader.locator("main").textContent()) ?? "";
    observe("Reader extraction of article.html", "simulated", {
      via: "Extensions.triggerAction on the article tab",
      heading: await h1.textContent(),
      blocks: await reader.locator("[data-block-id]").count(),
      sponsoredAbsent: !body.includes("Sponsored"),
      fixtureLinksAbsent: !(await reader.locator('a[href^="javascript:"]').count()),
      iframes: await reader.locator("iframe").count(),
      focus: await focusedDescription(reader),
    });
    expect(body.includes("Sponsored")).toBe(false);
    axeResults.push(await runAxe(reader, "reader-article"));
    reflow.push(...(await checkReflow(reader, "reader-article")));

    const prefs = reader.getByText("Reading preferences", { exact: true });
    await tabTo(reader, prefs, "Reading preferences (summary)");
    await reader.keyboard.press("Enter");
    const size = reader.getByRole("spinbutton", { name: /Text size/u }).or(reader.getByRole("textbox", { name: /Text size/u })).first();
    await tabTo(reader, size, "Text size (%)");
    await reader.keyboard.press("ControlOrMeta+a");
    await reader.keyboard.type("150");
    await reader.keyboard.press("Tab");
    await reader.waitForTimeout(500);
    const fontSize = await reader.locator("main").evaluate((el) => getComputedStyle(el).fontSize);
    const save = reader.getByRole("button", { name: "Save document" });
    await tabTo(reader, save, "Save document", { backwards: true, max: 100 });
    await reader.keyboard.press("Enter");
    await expect(reader).toHaveURL(/\?document=/u);
    const savedUrl = reader.url();
    await reader.reload();
    await expect(reader.getByRole("heading", { level: 1 })).toContainText("Reader:");
    const sizeField = (page: Page) => page.getByRole("spinbutton", { name: /Text size/u }).or(page.getByRole("textbox", { name: /Text size/u })).first();
    // The preferences disclosure starts closed after a reload; open it with the keyboard.
    await tabTo(reader, reader.getByText("Reading preferences", { exact: true }), "Reading preferences (after reload)");
    await reader.keyboard.press("Enter");
    const sizeAfter = await sizeField(reader).inputValue({ timeout: 5_000 });
    // A bookmark needs a current block: move to the first one with Next block (keyboard).
    const next = reader.getByRole("button", { name: "Next block" });
    await tabTo(reader, next, "Next block", { max: 100 });
    await reader.keyboard.press("Enter");
    const bookmark = reader.getByRole("button", { name: "Bookmark current block" });
    await tabTo(reader, bookmark, "Bookmark current block", { max: 100 });
    await reader.keyboard.press("Enter");
    const bookmarkList = reader.getByRole("list", { name: "Bookmarks in this document" }).locator("li");
    await expect(bookmarkList).toHaveCount(1);
    const bookmarks = await bookmarkList.allTextContents();
    observe("Reader preferences, save, reload, bookmark", "real", {
      choiceShown,
      mainFontSizeAt150: fontSize,
      savedUrl: savedUrl.replace(/chrome-extension:\/\/[a-p]+/u, "chrome-extension://<reader>"),
      textSizeAfterReload: sizeAfter,
      bookmarks,
      focus: await focusedDescription(reader),
    });
    expect(sizeAfter).toBe("150");
    axeResults.push(await runAxe(reader, "reader-saved-document"));

    // Browser restart on the same profile: preferences and the bookmark must survive.
    const documentPath = new URL(savedUrl).search;
    await restartBrowser();
    const reopened = await context.newPage();
    await reopened.goto(`chrome-extension://${suite.readerId}/reader.html${documentPath}`);
    await expect(reopened.getByRole("heading", { level: 1 })).toContainText("Reader:");
    await tabTo(reopened, reopened.getByText("Reading preferences", { exact: true }), "Reading preferences (after restart)");
    await reopened.keyboard.press("Enter");
    const sizeAfterRestart = await sizeField(reopened).inputValue({ timeout: 5_000 });
    const bookmarksAfterRestart = await reopened.getByRole("list", { name: "Bookmarks in this document" }).locator("li").allTextContents();
    observe("Reader after browser restart (same profile)", "real", {
      textSizeAfterRestart: sizeAfterRestart,
      mainFontSize: await reopened.locator("main").evaluate((el) => getComputedStyle(el).fontSize),
      bookmarksAfterRestart,
    });
    expect(sizeAfterRestart).toBe("150");
    expect(bookmarksAfterRestart).toEqual(bookmarks);
    reader = reopened;
    await reader.goto(`chrome-extension://${suite.readerId}/reader.html`);
    await expect(reader.getByRole("list", { name: "Saved documents" })).toBeVisible();
    axeResults.push(await runAxe(reader, "reader-library"));
    reflow.push(...(await checkReflow(reader, "reader-library")));
  });

  // Zoom evidence (emulated): no horizontal scrolling in any checked view at 200 % and 400 %.
  for (const result of reflow) {
    const diagnostics = `scrollWidth=${result.scrollWidth}, clientWidth=${result.clientWidth}, overflowing=${JSON.stringify(result.overflowingElements)}, scrolling=${JSON.stringify(result.scrollingElements)}`;
    expect.soft(result.horizontalOverflow, `${result.view} at ${result.zoom * 100}%: ${diagnostics}`).toBe(false);
  }
  // axe-core in the real browser: no WCAG 2.x A/AA or best-practice violations in any view.
  for (const result of axeResults) expect.soft(result.violations, result.view).toEqual([]);
});
