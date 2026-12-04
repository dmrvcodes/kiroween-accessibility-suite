/**
 * One live, read-only judge-flow smoke against the hosted demo and gateway.
 * Builds are extracted from the two release ZIPs before Chrome loads them. No transcript,
 * credential, audio or browser profile is retained. This spends one short Deepgram session.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchSuite, type Suite } from "../src/browser.ts";
import { checkReflow, runAxe, type AxeSummary } from "../src/evidence.ts";
import { ROOT } from "../src/services.ts";

const DEMO = "https://kiroween-accessibility-demo.onrender.com/";
const captionsZip = join(ROOT, "apps/captions/.output/accessibilitycaptions-0.0.0-chrome-judge.zip");
const readerZip = join(ROOT, "apps/reader/.output/accessibilityreader-0.0.0-chrome-judge.zip");
const extracted = mkdtempSync(join(tmpdir(), "kiroween-release-smoke-"));
const captionsBuild = join(extracted, "captions");
const readerBuild = join(extracted, "reader");
let suite: Suite | undefined;
const accessibility: AxeSummary[] = [];
const expectColdStart = process.env.EXPECT_COLD_START === "1";

async function scan(page: Parameters<typeof runAxe>[0], view: string): Promise<void> {
  const result = await runAxe(page, view);
  accessibility.push(result);
  assert.deepEqual(result.violations, [], `${view} has axe violations`);
  const reflow = await checkReflow(page, view);
  assert.ok(reflow.every((item) => !item.horizontalOverflow), `${view} overflows at 200% or 400%`);
}

try {
  mkdirSync(captionsBuild);
  mkdirSync(readerBuild);
  execFileSync("unzip", ["-q", captionsZip, "-d", captionsBuild]);
  execFileSync("unzip", ["-q", readerZip, "-d", readerBuild]);
  suite = await launchSuite({ captionsBuild, readerBuild, viewport: { width: 1280, height: 800 } });
  assert.equal(suite.captionsId, "glhfgejoljbmglaffgpjhgkpgpmenimc", "Captions ID differs from the gateway allowlist");

  const demo = await suite.context.newPage();
  await demo.goto(DEMO, { waitUntil: "domcontentloaded" });
  await demo.evaluate(async () => {
    const video = document.querySelector<HTMLVideoElement>("video[data-captions-demo-media]");
    if (video === null) throw new Error("Narrated demo video is missing");
    video.loop = true;
    await video.play();
  });
  await suite.triggerAction(suite.captionsId, demo);
  const panel = await suite.sidePanel();
  await panel.getByRole("heading", { name: "Captions", level: 1 }).waitFor();
  assert.equal(await panel.getByRole("textbox", { name: "Access code" }).count(), 0, "Judge build still asks for a code");
  if (!expectColdStart) await scan(panel, "judge-captions-stopped");
  await panel.getByRole("checkbox", { name: /I understand that this tab's audio/u }).check();
  const startedAt = Date.now();
  await panel.getByRole("button", { name: "Start captions" }).click();
  const sessionStatus = panel.getByRole("region", { name: "Session" }).getByRole("status").first();
  const statuses: string[] = [];
  let wakingSeenAtMs: number | null = null;
  const statusPoll = setInterval(() => {
    sessionStatus.textContent().then((value) => {
      if (value !== null && statuses.at(-1) !== value) statuses.push(value);
      if (value?.includes("Starting the caption service") && wakingSeenAtMs === null) wakingSeenAtMs = Date.now() - startedAt;
    }, () => undefined);
  }, 100);
  try {
    await panel.getByText("Active: capturing this tab's audio and showing captions.").waitFor({ timeout: 100_000 });
  } finally {
    clearInterval(statusPoll);
  }
  const finalStatus = await sessionStatus.textContent();
  if (finalStatus !== null && statuses.at(-1) !== finalStatus) statuses.push(finalStatus);
  const activeMs = Date.now() - startedAt;
  const wakingTextObserved = statuses.some((value) => value.includes("Starting the caption service"));
  if (expectColdStart) assert.ok(wakingTextObserved, "No real-panel waking text observed during the expected cold start");
  const finals = panel.getByRole("log", { name: "Final captions" }).locator("li");
  await finals.nth(1).waitFor({ timeout: 100_000 });
  const finalCount = await finals.count();
  await scan(panel, "judge-captions-active");

  await panel.getByRole("button", { name: "Recover missed moment" }).click();
  const recoveryHeading = panel.getByRole("heading", { name: /Missed moment:/u });
  await recoveryHeading.waitFor();
  await scan(panel, "judge-captions-recovery");
  const firstMoment = panel.locator(".recovery").getByRole("radio").first();
  await firstMoment.check();
  const downloadEvent = panel.waitForEvent("download", { timeout: 15_000 });
  await panel.getByRole("button", { name: "Export selected moment to Reader" }).click();
  const download = await downloadEvent;
  const downloadPath = await download.path();
  assert.ok(downloadPath, "Export did not produce a file");
  const exported = readFileSync(downloadPath, "utf8");
  const bundle = JSON.parse(exported) as { sourceApp: string; resumeTarget?: { blockId: string }; document?: { blocks?: unknown[] } };
  assert.equal(bundle.sourceApp, "captions");
  assert.ok(bundle.resumeTarget?.blockId, "Export omitted the selected resume point");
  assert.ok((bundle.document?.blocks?.length ?? 0) > 0, "Export has no finalized captions");
  assert.ok(!exported.includes("sc1."), "Export contains a credential");

  await panel.getByRole("button", { name: "Copy for Reader" }).click();
  await panel.getByText("Transcript copied. Open Reader and choose Paste Captions transcript.").waitFor();

  const reader = await suite.context.newPage();
  await reader.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const started = play.call(this);
      if (this instanceof HTMLAudioElement) {
        void started.then(
          () => { document.documentElement.dataset.hostedTtsPlayback = "started"; },
          () => undefined,
        );
      }
      return started;
    };
  });
  await reader.goto(`chrome-extension://${suite.readerId}/reader.html`);
  await reader.getByRole("button", { name: "Paste Captions transcript" }).click();
  await reader.getByRole("heading", { level: 1, name: /^Reader: Captions/u }).waitFor();
  const resume = reader.getByRole("region", { name: "Resume point" }).getByRole("button", { name: /^Continue from/u });
  await resume.waitFor();
  await scan(reader, "judge-reader-imported");
  await resume.click();
  const focused = await reader.evaluate(() => document.activeElement?.getAttribute("data-block-id"));
  assert.equal(focused, bundle.resumeTarget.blockId, "Reader did not focus the selected caption");
  const beforeSpeech = await reader.locator("#reader-speech-state").textContent();
  await reader.getByRole("button", { name: "Play" }).click();
  await reader.waitForFunction((before) => document.querySelector("#reader-speech-state")?.textContent !== before, beforeSpeech, {
    timeout: 10_000,
  });
  await reader.getByRole("button", { name: "Stop" }).click();

  await reader.getByLabel("Voice").selectOption("kiroween:cloud:aura-2-helena-en");
  const ttsResponsePromise = reader.waitForResponse((response) => response.url().endsWith("/v1/tts") && response.request().method() === "POST", { timeout: 30_000 });
  await reader.getByRole("button", { name: "Play" }).click();
  const ttsResponse = await ttsResponsePromise;
  assert.equal(ttsResponse.status(), 200, "Hosted TTS request failed");
  assert.match(ttsResponse.headers()["content-type"] ?? "", /audio\/mpeg/u, "Hosted TTS did not return MP3 audio");
  await reader.waitForFunction(() => document.documentElement.dataset.hostedTtsPlayback === "started", null, { timeout: 15_000 });
  await reader.getByRole("button", { name: "Stop" }).click();
  await panel.getByRole("button", { name: "Stop captions" }).click();
  await panel.getByText("Stopped. Captions is not capturing audio.").waitFor({ timeout: 10_000 });
  assert.equal(await suite.offscreenTargetId(), null, "Stop left the offscreen document open");

  process.stdout.write(JSON.stringify({
    result: "passed",
    browser: suite.browserVersion,
    captionsId: suite.captionsId,
    startToActiveMs: activeMs,
    wakingTextObserved,
    wakingSeenAtMs,
    expectedColdStart: expectColdStart,
    finalsAtRecovery: finalCount,
    exportedBlocks: bundle.document?.blocks?.length,
    clipboardHandoff: true,
    resumeFocused: true,
    readerSpeechStateChanged: true,
    hostedTtsStatus: ttsResponse.status(),
    hostedTtsContentType: ttsResponse.headers()["content-type"],
    hostedTtsPlaybackStarted: true,
    stopClosedOffscreen: true,
    axeViews: accessibility.length,
    axeViolations: accessibility.reduce((count, result) => count + result.violations.length, 0),
    reflow: `200% and 400% passed in ${accessibility.length} extension views`,
  }, null, 2) + "\n");
} finally {
  try {
    await suite?.close();
  } finally {
    rmSync(extracted, { recursive: true, force: true });
  }
}
