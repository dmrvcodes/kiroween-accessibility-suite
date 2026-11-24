/**
 * Local services for browser verification: the speech gateway with its deterministic fake
 * provider and a throwaway access code, and the demo page server. Both run as child processes
 * of the test run and are stopped by `stop()`. The access code is generated in memory for each
 * run and never written to disk; only its scrypt hash reaches the gateway environment.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "..", "..");
export const GATEWAY_PORT = 8787;
export const DEMO_PORT = 5173;
export const DEMO_ORIGIN = `http://127.0.0.1:${DEMO_PORT}`;

export interface GatewayLogLine {
  readonly at: number;
  readonly msg?: string;
  readonly end?: string;
  readonly [key: string]: unknown;
}

export interface Services {
  readonly accessCode: string;
  readonly gatewayLog: GatewayLogLine[];
  /**
   * Simulates a network stall then drop between Captions and the gateway: every open connection
   * stops forwarding for `ms` (the sockets stay open, so nothing notices), then is destroyed.
   * Resolves after the drop. New connections are forwarded normally.
   */
  stallAndDrop(ms: number): Promise<void>;
  stop(): Promise<void>;
}

/** The gateway listens here; a TCP proxy on GATEWAY_PORT (the extension's configured port) forwards to it. */
const UPSTREAM_GATEWAY_PORT = 8788;

interface Proxy {
  readonly server: Server;
  readonly pairs: Set<{ client: Socket; upstream: Socket }>;
}

function startProxy(): Promise<Proxy> {
  const pairs = new Set<{ client: Socket; upstream: Socket }>();
  const server = createServer((client) => {
    const upstream = connect(UPSTREAM_GATEWAY_PORT, "127.0.0.1");
    const pair = { client, upstream };
    pairs.add(pair);
    client.pipe(upstream);
    upstream.pipe(client);
    const end = (): void => {
      pairs.delete(pair);
      client.destroy();
      upstream.destroy();
    };
    client.on("error", end);
    upstream.on("error", end);
    client.on("close", end);
    upstream.on("close", end);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(GATEWAY_PORT, "127.0.0.1", () => resolve({ server, pairs }));
  });
}

/** Keeps the message, end code and counts of a gateway log line; drops host name and process ID. */
export function redactGatewayLine(line: GatewayLogLine): Record<string, unknown> {
  const { hostname: _hostname, pid: _pid, time: _time, level: _level, ...rest } = line;
  return rest;
}

async function assertPortFree(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error(`Port ${port} is in use. Stop the process using it before running the browser tests.`)));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
  });
}

function run(args: string[], env: NodeJS.ProcessEnv = {}): ChildProcess {
  return spawn("pnpm", args, { cwd: ROOT, env: { ...process.env, ...env }, detached: true, stdio: ["pipe", "pipe", "pipe"] });
}

async function hashCode(code: string): Promise<string> {
  const child = run(["--silent", "--filter", "@accessibility/speech-gateway", "hash-code"]);
  let out = "";
  let err = "";
  child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
  child.stderr?.on("data", (chunk: Buffer) => (err += chunk.toString("utf8")));
  child.stdin?.end(code);
  const exit = await new Promise<number | null>((resolve) => child.once("exit", resolve));
  const hash = out.trim();
  if (exit !== 0 || !hash.startsWith("scrypt:")) throw new Error(`hash-code failed (${exit}): ${err.slice(0, 200)}`);
  return hash;
}

function waitFor(child: ChildProcess, predicate: (text: string) => boolean, label: string, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    let seen = "";
    const timer = setTimeout(() => reject(new Error(`${label} did not start within ${timeoutMs} ms: ${seen.slice(-400)}`)), timeoutMs);
    const onData = (chunk: Buffer): void => {
      seen += chunk.toString("utf8");
      if (predicate(seen)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`${label} exited early (${code}): ${seen.slice(-400)}`));
    });
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.pid === undefined) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    return;
  }
  const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 5_000));
  if ((await Promise.race([exited, timeout])) === "timeout") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export async function startServices(): Promise<Services> {
  await assertPortFree(GATEWAY_PORT);
  await assertPortFree(DEMO_PORT);
  await assertPortFree(UPSTREAM_GATEWAY_PORT);
  const accessCode = `e2e-${randomBytes(12).toString("base64url")}`;
  const hash = await hashCode(accessCode);
  const gatewayLog: GatewayLogLine[] = [];
  const gateway = run(["--filter", "@accessibility/speech-gateway", "exec", "tsx", "src/index.ts"], {
    SPEECH_PROVIDER: "fake",
    SPEECH_GATEWAY_PORT: String(UPSTREAM_GATEWAY_PORT),
    SPEECH_GATEWAY_ACCESS_CODE_HASHES: hash,
    // Default limits otherwise (1 stream per grant, 3,600 s audio, 1,800 s per stream).
  });
  let buffer = "";
  gateway.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let index: number;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      try {
        gatewayLog.push({ at: Date.now(), ...(JSON.parse(line) as Record<string, unknown>) });
      } catch {
        // pnpm banner lines are not JSON.
      }
    }
  });
  const gatewayReady = waitFor(gateway, (text) => text.includes("speech gateway ready"), "speech gateway");
  const demo = run(["--filter", "@accessibility/demo", "exec", "vite", "--logLevel", "info"]);
  const demoReady = waitFor(demo, (text) => text.includes(`${DEMO_PORT}`), "demo server");
  let proxy: Proxy;
  try {
    await Promise.all([gatewayReady, demoReady]);
    proxy = await startProxy();
  } catch (error) {
    await Promise.all([stopChild(gateway), stopChild(demo)]);
    throw error;
  }
  return {
    accessCode,
    gatewayLog,
    stallAndDrop: async (ms) => {
      const stalled = [...proxy.pairs];
      for (const { client, upstream } of stalled) {
        client.unpipe(upstream);
        upstream.unpipe(client);
        client.pause();
        upstream.pause();
      }
      await new Promise((resolve) => setTimeout(resolve, ms));
      for (const { client, upstream } of stalled) {
        client.destroy();
        upstream.destroy();
      }
    },
    stop: async () => {
      for (const { client, upstream } of proxy.pairs) {
        client.destroy();
        upstream.destroy();
      }
      await new Promise<void>((resolve) => proxy.server.close(() => resolve()));
      await Promise.all([stopChild(gateway), stopChild(demo)]);
    },
  };
}
