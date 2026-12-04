/** Admission smoke for the two-stream public demo grant; optional CC0 demo-audio check. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { WebSocket } from "ws";

const gateway = "https://kiroween-accessibility-gateway.onrender.com";
const origin = "chrome-extension://glhfgejoljbmglaffgpjhgkpgpmenimc";
const checkAudio = process.argv.includes("--audio");
type Outcome = { readonly type: "stream.ready" | "stream.end"; readonly reason?: { readonly code: string } };

async function waitFor<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Gateway did not answer within ${ms} ms`)), ms);
    })]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function credential(): Promise<string> {
  const response = await fetch(`${gateway}/v1/session-credentials`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ accessCode: "public-demo" }),
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(response.status, 201, `Credential exchange returned ${response.status}`);
  const body = await response.json() as { credential?: unknown };
  assert.equal(typeof body.credential, "string");
  return body.credential as string;
}

interface Client {
  readonly socket: WebSocket;
  readonly sessionId: string;
  readonly outcome: Promise<Outcome>;
  readonly metrics: { finals: number };
}

async function connect(token: string): Promise<Client> {
  const sessionId = randomUUID();
  const socket = new WebSocket(gateway.replace(/^https:/u, "wss:") + "/stream", { origin });
  const metrics = { finals: 0 };
  const outcome = new Promise<Outcome>((resolve, reject) => {
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      try {
        const message = JSON.parse(String(data)) as Outcome & { event?: { type?: string } };
        if (message.type === "transcript" && message.event?.type === "final") metrics.finals++;
        if (message.type === "stream.ready" || message.type === "stream.end") resolve(message);
      } catch (error) {
        reject(error);
      }
    });
    socket.once("error", reject);
  });
  await waitFor(new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  }), 15_000);
  socket.send(JSON.stringify({
    type: "stream.configure", protocolVersion: 1, sessionId, encoding: "pcm_s16le",
    sampleRateHz: 16_000, channels: 1, language: "en", credential: token,
  }));
  return { socket, sessionId, outcome, metrics };
}

async function streamDemoAudio(clients: readonly Client[]): Promise<void> {
  const source = join(import.meta.dirname, "../../demo/public/media/lesson-narrated.webm");
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", source, "-t", "12", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], {
    maxBuffer: 1024 * 1024,
  });
  const frameSamples = 1_600;
  const frameBytes = frameSamples * 2;
  const totalFrames = Math.floor(pcm.length / frameBytes) + 20; // two seconds of silence to flush the last phrase
  const silence = Buffer.alloc(frameBytes);
  for (let seq = 0; seq < totalFrames; seq++) {
    const start = seq * frameBytes;
    const frame = start + frameBytes <= pcm.length ? pcm.subarray(start, start + frameBytes) : silence;
    for (const client of clients) {
      client.socket.send(JSON.stringify({
        type: "audio.frame", protocolVersion: 1, sessionId: client.sessionId,
        seq, byteLength: frameBytes, startSample: seq * frameSamples, sampleCount: frameSamples,
      }));
      client.socket.send(frame);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

async function stop(client: Client): Promise<void> {
  if (client.socket.readyState !== WebSocket.OPEN) return;
  client.socket.send(JSON.stringify({
    type: "stream.end", protocolVersion: 1, sessionId: client.sessionId, reason: { code: "client_stop" },
  }));
  await waitFor(new Promise<void>((resolve) => client.socket.once("close", () => resolve())), 5_000)
    .catch(() => client.socket.terminate());
}

const clients: Client[] = [];
try {
  const token = await credential();
  clients.push(...await Promise.all([connect(token), connect(token)]));
  const first = await Promise.all(clients.map((client) => waitFor(client.outcome, 20_000)));
  assert.ok(first.every((outcome) => outcome.type === "stream.ready"), "Two streams were not admitted");
  if (checkAudio) {
    await streamDemoAudio(clients);
    assert.ok(clients.every((client) => client.metrics.finals > 0), "Both streams did not produce final captions");
  }
  const excess = await connect(token);
  clients.push(excess);
  const rejection = await waitFor(excess.outcome, 10_000);
  assert.equal(rejection.type, "stream.end");
  assert.equal(rejection.reason?.code, "concurrency_limit");
  await stop(clients[0]!);
  const replacement = await connect(token);
  clients.push(replacement);
  assert.equal((await waitFor(replacement.outcome, 20_000)).type, "stream.ready", "Freed slot was not reusable");
  process.stdout.write(JSON.stringify({
    result: "passed", admittedTogether: 2,
    ...(checkAudio ? { demoAudioSecondsPerStream: 14, finalCaptionsPerStream: clients.slice(0, 2).map((client) => client.metrics.finals) } : {}),
    excessReason: rejection.reason?.code, slotReused: true,
  }) + "\n");
} finally {
  await Promise.allSettled(clients.map(stop));
}
