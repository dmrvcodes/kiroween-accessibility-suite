/**
 * Speech gateway HTTP/WebSocket server (C-3, C-5, C-12).
 *
 * - `GET /health`: liveness only. No secrets, counters or session details.
 * - `POST /v1/session-credentials`: exchanges an access code for a short-lived stream
 *   credential (grants mode only). Rate-limited per client address before the code is checked.
 * - `GET /stream` (WebSocket): one protocol-v1 stream per socket, see `StreamSession`.
 *
 * The WebSocket library's own payload cap is the protocol maximum, so anything larger is cut
 * off by the library with close code 1009. Smaller oversized messages reach the session,
 * which applies the configured (lower) frame limit and sends a typed `stream.end` first.
 */
import websocket from "@fastify/websocket";
import {
  CREDENTIAL_EXCHANGE_PATH,
  GATEWAY_STREAM_PATH,
  credentialExchangeRequestSchema,
  MAX_GATEWAY_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type CredentialExchangeError,
  type CredentialExchangeErrorCode,
  type CredentialExchangeResponse,
} from "@accessibility/core/speech-protocol";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyServerOptions } from "fastify";
import type { WebSocket } from "ws";
import type { CredentialEndpoint } from "./auth/create-access";
import type { StreamAuthorizer } from "./auth/stream-authorizer";
import type { GatewayConfig } from "./config";
import { createOriginPolicy } from "./protocol/origin-policy";
import type { SpeechProvider } from "./providers/speech-provider";
import { systemScheduler, type Scheduler } from "./sessions/scheduler";
import { createSessionRegistry } from "./sessions/session-registry";
import { StreamSession, type GatewayLogger } from "./sessions/stream-session";

export const STREAM_PATH = GATEWAY_STREAM_PATH;
export const HEALTH_PATH = "/health";
const SHUTDOWN_GRACE_MS = 1_000;
/** `{"accessCode": "..."}` with a 128-character code fits comfortably. */
const EXCHANGE_BODY_LIMIT_BYTES = 1024;

export interface GatewayServerOptions {
  readonly config: GatewayConfig;
  readonly provider: SpeechProvider;
  readonly authorizer: StreamAuthorizer;
  /** Access-code exchange; omitted (no route) in dev-allow-all mode. */
  readonly credentials?: CredentialEndpoint | null;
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

  const credentials = options.credentials ?? null;
  if (credentials !== null) {
    const replyError = (reply: FastifyReply, status: number, code: CredentialExchangeErrorCode, message: string) =>
      reply.code(status).header("cache-control", "no-store").send({ error: { code, message } } satisfies CredentialExchangeError);

    app.post(
      CREDENTIAL_EXCHANGE_PATH,
      {
        logLevel: "silent",
        bodyLimit: EXCHANGE_BODY_LIMIT_BYTES,
        // Runs before the body is read, so rejected requests cost no parsing or scrypt work.
        onRequest: async (request, reply) => {
          // Browsers always send Origin on a cross-origin POST, so this keeps web pages out. A
          // missing Origin (curl, scripts) is allowed: the access code is the authentication.
          const origin = request.headers.origin;
          if (credentials.publicDemo && origin === undefined) {
            return replyError(reply, 403, "origin_not_allowed", "A browser extension origin is required.");
          }
          if (origin !== undefined && !isAllowedOrigin(origin)) {
            return replyError(reply, 403, "origin_not_allowed", "Only allowed browser-extension origins may request credentials.");
          }
          const verdict = credentials.rateLimiter.take(request.ip, scheduler.now());
          if (!verdict.ok) {
            reply.header("retry-after", String(Math.ceil(verdict.retryAfterMs / 1000)));
            return replyError(reply, 429, "rate_limited", "Too many access-code attempts. Wait and try again.");
          }
          return undefined;
        },
        // Malformed JSON, wrong content type and oversized bodies get the typed error shape;
        // parser messages are not returned because they can quote the body.
        errorHandler: (error, _request, reply) => {
          const status = typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 400;
          return replyError(reply, status, "invalid_request", "Send a JSON body with an accessCode string.");
        },
      },
      async (request, reply) => {
        const parsed = credentialExchangeRequestSchema.safeParse(request.body);
        if (!parsed.success) return replyError(reply, 400, "invalid_request", "Send a JSON body with an accessCode string.");
        const result = await credentials.exchange.exchange(parsed.data.accessCode);
        if (!result.ok) {
          logger.info({ exchange: result.code }, "credential exchange rejected");
          switch (result.code) {
            case "invalid_access_code":
              return replyError(reply, 401, result.code, "The access code is not valid.");
            case "grant_expired":
              return replyError(reply, 403, result.code, "This access code has expired.");
            case "quota_exhausted":
              return replyError(reply, 403, result.code, "This access code has used its audio quota.");
          }
        }
        logger.info({ exchange: "issued" }, "credential exchange issued");
        return reply
          .code(201)
          .header("cache-control", "no-store")
          .send({ protocolVersion: PROTOCOL_VERSION, credential: result.credential, expiresAt: result.expiresAt } satisfies CredentialExchangeResponse);
      },
    );
  }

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
