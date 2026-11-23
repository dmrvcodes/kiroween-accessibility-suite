/**
 * Speech gateway HTTP/WebSocket server (C-3, C-5, C-12).
 *
 * - `GET /health`: liveness only. No secrets, counters or session details.
 * - `GET /stream` (WebSocket): one protocol-v1 stream per socket, see `StreamSession`.
 *
 * The WebSocket library's own payload cap is the protocol maximum, so anything larger is cut
 * off by the library with close code 1009. Smaller oversized messages reach the session,
 * which applies the configured (lower) frame limit and sends a typed `stream.end` first.
 */
import websocket from "@fastify/websocket";
import { MAX_GATEWAY_MESSAGE_BYTES, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { WebSocket } from "ws";
import type { StreamAuthorizer } from "./auth/stream-authorizer";
import type { GatewayConfig } from "./config";
import { createOriginPolicy } from "./protocol/origin-policy";
import type { SpeechProvider } from "./providers/speech-provider";
import { systemScheduler, type Scheduler } from "./sessions/scheduler";
import { createSessionRegistry } from "./sessions/session-registry";
import { StreamSession, type GatewayLogger } from "./sessions/stream-session";

export const STREAM_PATH = "/stream";
export const HEALTH_PATH = "/health";
const SHUTDOWN_GRACE_MS = 1_000;

export interface GatewayServerOptions {
  readonly config: GatewayConfig;
  readonly provider: SpeechProvider;
  readonly authorizer: StreamAuthorizer;
  readonly scheduler?: Scheduler;
  readonly logger?: FastifyServerOptions["logger"];
  /** Observes each stream session (tests). */
  readonly onSession?: (session: StreamSession) => void;
}

export interface HealthResponse {
  readonly status: "ok";
  readonly service: "speech-gateway";
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly provider: string;
}

export async function buildServer(options: GatewayServerOptions): Promise<FastifyInstance> {
  const { config, provider, authorizer } = options;
  const scheduler = options.scheduler ?? systemScheduler;
  const app = Fastify({ logger: options.logger ?? false });
  const isAllowedOrigin = createOriginPolicy(config.allowedExtensionIds);
  const registry = createSessionRegistry(config.limits.maxConcurrentStreams);
  const live = new Map<StreamSession, WebSocket>();
  const logger: GatewayLogger = {
    info: (fields, message) => app.log.info(fields, message),
    warn: (fields, message) => app.log.warn(fields, message),
  };

  await app.register(websocket, {
    options: { maxPayload: MAX_GATEWAY_MESSAGE_BYTES },
    preClose: async () => {
      const closing = [...live.entries()].map(
        ([session, socket]) =>
          new Promise<void>((resolve) => {
            const cancel = scheduler.setTimeout(() => {
              socket.terminate();
              resolve();
            }, SHUTDOWN_GRACE_MS);
            void session.ended.then(() => {
              socket.once("close", () => {
                cancel();
                resolve();
              });
              if (socket.readyState === socket.CLOSED) {
                cancel();
                resolve();
              }
            });
            session.shutdown();
          }),
      );
      await Promise.all(closing);
    },
  });

  // Per-route `logLevel: "silent"` disables Fastify's request/response lines (URLs, addresses);
  // the gateway logs its own count-only stream summaries through `app.log`.
  app.get(HEALTH_PATH, { logLevel: "silent" }, async (): Promise<HealthResponse> => ({
    status: "ok",
    service: "speech-gateway",
    protocolVersion: PROTOCOL_VERSION,
    provider: provider.name,
  }));

  app.get(STREAM_PATH, { websocket: true, logLevel: "silent" }, (socket, request) => {
    const origin = request.headers.origin;
    const session = new StreamSession({
      transport: {
        sendText: (text) => socket.send(text),
        close: (code, reason) => socket.close(code, reason),
      },
      scheduler,
      provider,
      authorizer,
      registry,
      limits: config.limits,
      logger,
      origin,
      originAllowed: isAllowedOrigin(origin),
    });
    live.set(session, socket);
    void session.ended.then(() => live.delete(session));
    options.onSession?.(session);

    socket.on("message", (data, isBinary) => {
      const bytes = toUint8Array(data);
      if (isBinary) session.handleBinary(bytes);
      else session.handleText(new TextDecoder("utf-8", { fatal: false }).decode(bytes), bytes.byteLength);
    });
    socket.on("close", () => session.handleTransportClosed());
    socket.on("error", (error) => {
      logger.warn({ error: error.name }, "socket error");
      session.handleTransportClosed();
    });
    session.start();
  });

  return app;
}

function toUint8Array(data: Buffer | ArrayBuffer | Buffer[]): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return data;
}
