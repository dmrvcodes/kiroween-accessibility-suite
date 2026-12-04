/** Admission smoke for the two-stream public demo grant. Sends no user audio. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";

const gateway = "https://kiroween-accessibility-gateway.onrender.com";
const origin = "chrome-extension://glhfgejoljbmglaffgpjhgkpgpmenimc";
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

interface Client { readonly socket: WebSocket; readonly sessionId: string; readonly outcome: Promise<Outcome> }

async function connect(token: string): Promise<Client> {
  const sessionId = randomUUID();
  const socket = new WebSocket(gateway.replace(/^https:/u, "wss:") + "/stream", { origin });
  const outcome = new Promise<Outcome>((resolve, reject) => {
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      try {
        const message = JSON.parse(String(data)) as Outcome;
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
  return { socket, sessionId, outcome };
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
  const excess = await connect(token);
  clients.push(excess);
  const rejection = await waitFor(excess.outcome, 10_000);
  assert.equal(rejection.type, "stream.end");
  assert.equal(rejection.reason?.code, "concurrency_limit");
  await stop(clients[0]!);
  const replacement = await connect(token);
  clients.push(replacement);
  assert.equal((await waitFor(replacement.outcome, 20_000)).type, "stream.ready", "Freed slot was not reusable");
  process.stdout.write(JSON.stringify({ result: "passed", admittedTogether: 2, excessReason: rejection.reason?.code, slotReused: true }) + "\n");
} finally {
  await Promise.allSettled(clients.map(stop));
}
