/**
 * Gateway WebSocket protocol v1 (C-3, C-4, C-5, C-12). One socket carries exactly one session.
 * Shared by the Captions offscreen client and `apps/speech-gateway`; neither forks it.
 *
 * Client -> gateway
 * 1. `stream.configure` (text) once, right after the socket opens.
 * 2. After `stream.ready`, each audio chunk is sent as an `audio.frame` text header followed
 *    immediately by exactly one binary message of `byteLength` bytes. Header `seq` values
 *    increase per frame (gaps allowed after client-side loss); the gateway rejects a binary
 *    message without a pending header, a size mismatch, a duplicate or decreasing `seq`, and
 *    capture timing that overlaps an accepted frame.
 * 3. Optionally `stream.end` (text) as a typed, deliberate end before the client closes.
 *
 * Gateway -> client (text only)
 * - `stream.ready`, `transcript`, `stream.end`. Each carries `seq`, starting at 0 and
 *   increasing per message of the session. `stream.end` is the typed terminal message the
 *   gateway sends before it closes the socket for any rejection or limit.
 *
 * Client rejection policy (see the Captions `gateway-connection.ts`): any gateway message that
 * is not accepted (malformed, unsupported version, other session, duplicate or out-of-order
 * `seq`, wrong phase) is never applied and fails the connection closed.
 */
import { z } from "zod";
import {
  protocolVersionSchema,
  sequenceSchema,
  sessionIdSchema,
  transcriptEventSchema,
  type ProtocolVersion,
} from "./common";
import { PCM16_BYTES_PER_SAMPLE, PCM16_CHANNELS, PCM16_ENCODING } from "./pcm16";

/** Largest WebSocket message either peer accepts. A gateway may configure a lower frame limit. */
export const MAX_GATEWAY_MESSAGE_BYTES = 1024 * 1024;
/** Highest sample rate the schema admits; a gateway narrows this to its supported range. */
export const MAX_SCHEMA_SAMPLE_RATE_HZ = 384_000;

// ---- Client -> gateway ------------------------------------------------------------------

export interface StreamConfigureMessage {
  readonly type: "stream.configure";
  readonly protocolVersion: ProtocolVersion;
  readonly sessionId: string;
  readonly encoding: typeof PCM16_ENCODING;
  readonly sampleRateHz: number;
  readonly channels: typeof PCM16_CHANNELS;
  readonly language: "en";
  /**
   * Short-lived stream credential from `POST /v1/session-credentials` (Task 6). Browsers cannot
   * set an Authorization header on a WebSocket, so it travels in this first text message rather
   * than in the URL or a subprotocol header, which proxies and server logs commonly record.
   * Receivers must never log or echo it.
   */
  readonly credential?: string | undefined;
}

/** Upper bound for a stream credential; real credentials are well below this. */
export const MAX_STREAM_CREDENTIAL_LENGTH = 1024;

export interface AudioFrameHeader {
  readonly type: "audio.frame";
  readonly protocolVersion: ProtocolVersion;
  readonly sessionId: string;
  readonly seq: number;
  readonly byteLength: number;
  readonly startSample: number;
  readonly sampleCount: number;
}

/** Typed reasons a client gives in `stream.end`. */
export const CLIENT_END_CODES = ["client_stop"] as const;
export type ClientEndCode = (typeof CLIENT_END_CODES)[number];

export interface ClientStreamEndMessage {
  readonly type: "stream.end";
  readonly protocolVersion: ProtocolVersion;
  readonly sessionId: string;
  readonly reason: { readonly code: ClientEndCode };
}

export const streamConfigureMessageSchema = z.object({
  type: z.literal("stream.configure"),
  protocolVersion: protocolVersionSchema,
  sessionId: sessionIdSchema,
  encoding: z.literal(PCM16_ENCODING),
  sampleRateHz: z.number().int().positive().max(MAX_SCHEMA_SAMPLE_RATE_HZ),
  channels: z.literal(PCM16_CHANNELS),
  language: z.literal("en"),
  credential: z.string().min(1).max(MAX_STREAM_CREDENTIAL_LENGTH).optional(),
}) satisfies z.ZodType<StreamConfigureMessage>;

export const audioFrameHeaderSchema = z
  .object({
    type: z.literal("audio.frame"),
    protocolVersion: protocolVersionSchema,
    sessionId: sessionIdSchema,
    seq: sequenceSchema,
    byteLength: z.number().int().positive().max(MAX_GATEWAY_MESSAGE_BYTES),
    startSample: z.number().int().nonnegative(),
    sampleCount: z.number().int().positive(),
  })
  .refine((frame) => frame.byteLength === frame.sampleCount * PCM16_BYTES_PER_SAMPLE, {
    message: "byteLength must equal sampleCount * 2",
    path: ["byteLength"],
  }) satisfies z.ZodType<AudioFrameHeader>;

export const clientStreamEndMessageSchema = z.object({
  type: z.literal("stream.end"),
  protocolVersion: protocolVersionSchema,
  sessionId: sessionIdSchema,
  reason: z.object({ code: z.enum(CLIENT_END_CODES) }),
}) satisfies z.ZodType<ClientStreamEndMessage>;

export const gatewayClientMessageSchema = z.discriminatedUnion("type", [
  streamConfigureMessageSchema,
  audioFrameHeaderSchema,
  clientStreamEndMessageSchema,
]);
export type GatewayClientMessage = z.infer<typeof gatewayClientMessageSchema>;

// ---- Gateway -> client ------------------------------------------------------------------

/** Typed reasons a gateway gives in `stream.end` before closing. */
export const GATEWAY_END_CODES = [
  // Protocol violations (Task 2).
  "unsupported_version",
  "malformed_message",
  "invalid_configuration",
  "not_configured",
  "stale_session",
  "bad_sequence",
  "frame_too_large",
  // Negotiation and admission (Task 5).
  "unsupported_encoding",
  "unsupported_sample_rate",
  "origin_not_allowed",
  "unauthorized",
  "server_busy",
  // Access grants (Task 6). `unauthorized` also covers invalid and expired credentials.
  "concurrency_limit",
  "quota_exhausted",
  // Limits and lifecycle (Task 5).
  "idle_timeout",
  "session_duration_exceeded",
  "provider_unavailable",
  "provider_error",
  "server_shutdown",
] as const;
export type GatewayEndCode = (typeof GATEWAY_END_CODES)[number];

export interface GatewayEndReason {
  readonly code: GatewayEndCode;
  /** Safe diagnostic text; never audio, credentials or transcript content. */
  readonly message: string;
}

const serverEnvelope = { protocolVersion: protocolVersionSchema, seq: sequenceSchema };

export const gatewayServerMessageSchema = z.discriminatedUnion("type", [
  z.object({ ...serverEnvelope, type: z.literal("stream.ready"), sessionId: sessionIdSchema }),
  z
    .object({ ...serverEnvelope, type: z.literal("transcript"), sessionId: sessionIdSchema, event: transcriptEventSchema })
    .refine((message) => message.event.sessionId === message.sessionId, {
      message: "transcript event belongs to another session",
      path: ["event", "sessionId"],
    }),
  z.object({
    ...serverEnvelope,
    type: z.literal("stream.end"),
    /** Null when the gateway rejects the stream before a session was configured. */
    sessionId: sessionIdSchema.nullable(),
    reason: z.object({ code: z.enum(GATEWAY_END_CODES), message: z.string() }) satisfies z.ZodType<GatewayEndReason>,
  }),
]);
export type GatewayServerMessage = z.infer<typeof gatewayServerMessageSchema>;
