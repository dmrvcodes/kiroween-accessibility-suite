/** Single-pass held-out WER through the released Captions ZIP, hosted gateway and Deepgram. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { launchSuite, type Suite } from "../src/browser.ts";
import { ROOT } from "../src/services.ts";

const REFERENCE = "During the morning lesson, Maya placed a small paper boat in a bowl of water. She added three coins, one at a time, and watched the boat sink after the third coin. Then she folded a wider boat from the same sheet. It carried five coins before water reached the edge. The shape changed how the weight was spread.";
const audioPath = resolve(process.argv[2] ?? join(ROOT, "tmp/heldout-voice.m4a"));
const captionsZip = join(ROOT, "apps/captions/.output/accessibilitycaptions-0.0.0-chrome-judge.zip");
const readerZip = join(ROOT, "apps/reader/.output/accessibilityreader-0.0.0-chrome.zip");
const expectedHashes = {
  captions: "e8068138a55349d41cb5b9cd78ddbaf1188511763009f724053c32d379962c4a",
  reader: "60b03cddcb9b008df378b9cc63422a4d603b80a90c8d94dc988521a03dd8d501",
} as const;
const extracted = mkdtempSync(join(tmpdir(), "kiroween-heldout-"));
const captionsBuild = join(extracted, "captions");
const readerBuild = join(extracted, "reader");
let suite: Suite | undefined;
let server: Server | undefined;

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
}

interface Errors { readonly cost: number; readonly substitutions: number; readonly deletions: number; readonly insertions: number }

function countErrors(reference: readonly string[], result: readonly string[]): Errors {
  const table: Errors[][] = Array.from({ length: reference.length + 1 }, () => []);
  for (let i = 0; i <= reference.length; i++) {
    for (let j = 0; j <= result.length; j++) {
      if (i === 0) { table[i]![j] = { cost: j, substitutions: 0, deletions: 0, insertions: j }; continue; }
      if (j === 0) { table[i]![j] = { cost: i, substitutions: 0, deletions: i, insertions: 0 }; continue; }
      const diagonal = table[i - 1]![j - 1]!;
      if (reference[i - 1] === result[j - 1]) { table[i]![j] = diagonal; continue; }
      const above = table[i - 1]![j]!;
      const left = table[i]![j - 1]!;
      const candidates: Errors[] = [
        { ...diagonal, cost: diagonal.cost + 1, substitutions: diagonal.substitutions + 1 },
        { ...above, cost: above.cost + 1, deletions: above.deletions + 1 },
        { ...left, cost: left.cost + 1, insertions: left.insertions + 1 },
      ];
      table[i]![j] = candidates.reduce((best, candidate) => candidate.cost < best.cost ? candidate : best);
    }
  }
  return table[reference.length]![result.length]!;
}

async function serveAudio(buffer: Buffer, mime: string): Promise<{ origin: string; server: Server }> {
  const server = createServer((request, response) => {
    if (request.url === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end('<!doctype html><html lang="en"><title>Held-out lesson</title><body><h1>Held-out lesson</h1><audio controls src="/audio"></audio></body></html>');
      return;
    }
    if (request.url !== "/audio") { response.writeHead(404).end(); return; }
    const range = /^bytes=(\d+)-(\d*)$/u.exec(request.headers.range ?? "");
    const start = range === null ? 0 : Number(range[1]);
    const end = range === null || range[2] === "" ? buffer.length - 1 : Math.min(Number(range[2]), buffer.length - 1);
    if (start >= buffer.length || end < start) { response.writeHead(416, { "content-range": `bytes */${buffer.length}` }).end(); return; }
    response.writeHead(range === null ? 200 : 206, {
      "content-type": mime,
      "content-length": end - start + 1,
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      ...(range === null ? {} : { "content-range": `bytes ${start}-${end}/${buffer.length}` }),
    });
    response.end(buffer.subarray(start, end + 1));
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No local audio server port");
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

try {
  assert.ok(existsSync(audioPath), "The held-out audio file does not exist");
  const extension = extname(audioPath).toLowerCase();
  assert.ok(extension === ".m4a" || extension === ".wav", "Provide a single M4A or WAV recording");
  const audio = readFileSync(audioPath);
  assert.ok(audio.length > 1_000, "The audio file is too small");
  assert.equal(createHash("sha256").update(readFileSync(captionsZip)).digest("hex"), expectedHashes.captions, "Captions ZIP differs from the verified release");
  assert.equal(createHash("sha256").update(readFileSync(readerZip)).digest("hex"), expectedHashes.reader, "Reader ZIP differs from the verified release");
  mkdirSync(captionsBuild);
  mkdirSync(readerBuild);
  execFileSync("unzip", ["-q", captionsZip, "-d", captionsBuild]);
  execFileSync("unzip", ["-q", readerZip, "-d", readerBuild]);
  const served = await serveAudio(audio, extension === ".wav" ? "audio/wav" : "audio/mp4");
  server = served.server;
  suite = await launchSuite({ captionsBuild, readerBuild });
  const page = await suite.context.newPage();
  await page.goto(served.origin);
  await suite.triggerAction(suite.captionsId, page);
  const panel = await suite.sidePanel();
  await panel.getByRole("checkbox", { name: /I understand that this tab's audio/u }).check();
  const startedAt = Date.now();
  await panel.getByRole("button", { name: "Start captions" }).click();
  await panel.getByText("Active: capturing this tab's audio and showing captions.").waitFor({ timeout: 100_000 });
  const startToActiveMs = Date.now() - startedAt;
  const duration = await page.evaluate(async () => {
    const audioElement = document.querySelector<HTMLAudioElement>("audio");
    if (audioElement === null) throw new Error("Audio element missing");
    if (audioElement.readyState < HTMLMediaElement.HAVE_METADATA) {
      await new Promise<void>((resolveMetadata, rejectMetadata) => {
        audioElement.addEventListener("loadedmetadata", () => resolveMetadata(), { once: true });
        audioElement.addEventListener("error", () => rejectMetadata(new Error("Audio metadata failed to load")), { once: true });
      });
    }
    await audioElement.play();
    return audioElement.duration;
  });
  assert.ok(Number.isFinite(duration) && duration < 300, "Audio duration must be below five minutes");
  await page.waitForFunction(() => document.querySelector("audio")?.ended === true, undefined, { timeout: 330_000 });
  await panel.waitForTimeout(4_000);
  const captions = await panel.getByRole("log", { name: "Final captions" }).locator("li:not(.gap)").evaluateAll((elements) =>
    elements.map((element) => element.childNodes[0]?.textContent?.trim() ?? "").filter(Boolean)
  );
  const gapCount = await panel.getByRole("log", { name: "Final captions" }).locator("li.gap").count();
  assert.ok(captions.length > 0, "No final captions were produced");
  const reference = words(REFERENCE);
  assert.equal(reference.length, 59, "Reference was edited after being frozen");
  const recognized = words(captions.join(" "));
  const errors = countErrors(reference, recognized);
  await panel.getByRole("button", { name: "Stop captions" }).click();
  await panel.getByText("Stopped. Captions is not capturing audio.").waitFor({ timeout: 10_000 });
  process.stdout.write(JSON.stringify({
    path: "release ZIP → Chrome tabCapture → hosted gateway → Deepgram",
    browser: suite.browserVersion,
    audioDurationSeconds: Number(duration.toFixed(2)),
    startToActiveMs,
    finalCaptions: captions.length,
    gaps: gapCount,
    referenceWords: reference.length,
    recognizedWords: recognized.length,
    substitutions: errors.substitutions,
    deletions: errors.deletions,
    insertions: errors.insertions,
    wordErrors: errors.cost,
    werPercent: Number((100 * errors.cost / reference.length).toFixed(1)),
    finalizationLatency: "not measured on this recording",
  }, null, 2) + "\n");
} finally {
  try {
    await suite?.close();
  } finally {
    try {
      if (server !== undefined) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    } finally {
      rmSync(extracted, { recursive: true, force: true });
    }
  }
}
