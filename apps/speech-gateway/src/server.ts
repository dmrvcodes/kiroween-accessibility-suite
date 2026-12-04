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
import { TTS_GATEWAY_PATH, isReaderCloudVoiceId } from "@accessibility/core/tts";
import { z } from "zod";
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
import { createRateLimiter } from "./auth/rate-limiter";
import type { StreamAuthorizer } from "./auth/stream-authorizer";
import type { GatewayConfig } from "./config";
import { createOriginPolicy } from "./protocol/origin-policy";
import type { SpeechProvider } from "./providers/speech-provider";
import type { TtsSynthesizer } from "./providers/deepgram/tts";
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
  readonly ttsSynthesizer?: TtsSynthesizer | null;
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

  if (config.tts.enabled) {
    const tts = options.ttsSynthesizer;
    if (tts === null || tts === undefined) throw new Error("TTS is enabled without a synthesizer");
    const limiter = createRateLimiter({ perMinute: config.tts.maxRequestsPerMinute, burst: 5 });
    let usedCharacters = 0;
    const allowedTtsOrigin = (origin: string | undefined): origin is string => isAllowedOrigin(origin);
    const ttsError = (reply: FastifyReply, status: number, code: string) =>
      reply.code(status).header("cache-control", "no-store").send({ error: { code } });
    app.options(TTS_GATEWAY_PATH, { logLevel: "silent" }, (request, reply) => {
      const origin = request.headers.origin;
      if (!allowedTtsOrigin(origin)) return ttsError(reply, 403, "origin_not_allowed");
      return reply.code(204).header("access-control-allow-origin", origin)
        .header("access-control-allow-methods", "POST, OPTIONS")
        .header("access-control-allow-headers", "content-type, authorization")
        .header("access-control-max-age", "600").send();
    });
    app.post(TTS_GATEWAY_PATH, { logLevel: "silent", bodyLimit: 1024 }, async (request, reply) => {
      const origin = request.headers.origin;
      if (!allowedTtsOrigin(origin)) return ttsError(reply, 403, "origin_not_allowed");
      reply.header("access-control-allow-origin", origin).header("cache-control", "no-store");
      const verdict = limiter.take(request.ip, scheduler.now());
      if (!verdict.ok) return reply.header("retry-after", String(Math.ceil(verdict.retryAfterMs / 1000))).code(429).send({ error: { code: "rate_limited" } });
      const authorization = await authorizer.authorize({ origin, sessionId: crypto.randomUUID(), credential: bearerCredential(request.headers.authorization) });
      if (!authorization.ok) return ttsError(reply, 401, "unauthorized");
      authorization.lease.release();
      const parsed = z.object({
        text: z.string().min(1).max(config.tts.maxRequestCharacters).refine((value) => value.trim().length > 0),
        voice: z.string().refine(isReaderCloudVoiceId),
      }).strict().safeParse(request.body);
      if (!parsed.success || !isReaderCloudVoiceId(parsed.data.voice)) return ttsError(reply, 400, "invalid_request");
      if (usedCharacters + parsed.data.text.length > config.tts.maxTotalCharacters) return ttsError(reply, 429, "quota_exhausted");
      usedCharacters += parsed.data.text.length;
      try {
        const bytes = await tts.synthesize(parsed.data.text, parsed.data.voice);
        return reply.type("audio/mpeg").send(Buffer.from(bytes));
      } catch (error: unknown) {
        app.log.warn({ error: error instanceof Error ? error.name : "unknown" }, "TTS provider failed");
        return ttsError(reply, 502, "provider_unavailable");
      }
    });
  }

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

function bearerCredential(value: string | undefined): string | undefined {
  const match = /^Bearer ([A-Za-z0-9._-]{1,2048})$/.exec(value ?? "");
  return match?.[1];
}

function toUint8Array(data: Buffer | ArrayBuffer | Buffer[]): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return data;
}
