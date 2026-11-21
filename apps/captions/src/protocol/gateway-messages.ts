/**
 * Gateway WebSocket protocol v1 (C-3, C-4, C-12). One socket carries exactly one session.
 *
 * Client -> gateway
 * 1. `stream.configure` (text) once, right after the socket opens.
 * 2. After `stream.ready`, each audio chunk is sent as an `audio.frame` text header followed
 *    immediately by exactly one binary message of `byteLength` bytes. Header `seq` values
 *    start at 0 and increase by 1 per frame; the gateway rejects a binary message without a
 *    pending header, a size mismatch, and a duplicate or decreasing `seq`.
 *
 * Gateway -> client (text only)
 * - `stream.ready`, `transcript`, `stream.end`. Each carries `seq`, starting at 0 and
 *   increasing per message of the session. `stream.end` is the typed terminal message the
 *   gateway sends before it closes the socket.
 *
 * Client rejection policy (see `gateway-connection.ts`): any gateway message that is not
 * accepted (malformed, unsupported version, other session, duplicate or out-of-order `seq`,
 * wrong phase) is never applied and fails the connection closed. A version mismatch becomes
 * `protocol_mismatch`; everything else becomes `socket_failed`.
 */
import { z } from "zod";
import { PCM16_BYTES_PER_SAMPLE, PCM16_CHANNELS, PCM16_ENCODING } from "../audio/audio-frame";
import {
  protocolVersionSchema,
  sequenceSchema,
  sessionIdSchema,
  transcriptEventSchema,
  type ProtocolVersion,
} from "./common";

/** Largest WebSocket message either peer accepts. */
export const MAX_GATEWAY_MESSAGE_BYTES = 1024 * 1024;

// ---- Client -> gateway ------------------------------------------------------------------

export interface StreamConfigureMessage {
  readonly type: "stream.configure";
  readonly protocolVersion: ProtocolVersion;
  readonly sessionId: string;
  readonly encoding: typeof PCM16_ENCODING;
  readonly sampleRateHz: number;
  readonly channels: typeof PCM16_CHANNELS;
  readonly language: "en";
}

export interface AudioFrameHeader {
  readonly type: "audio.frame";
  readonly protocolVersion: ProtocolVersion;
  readonly sessionId: string;
  readonly seq: number;
  readonly byteLength: number;
  readonly startSample: number;
  readonly sampleCount: number;
}

const configureMessageSchema = z.object({
  type: z.literal("stream.configure"),
  protocolVersion: protocolVersionSchema,
  sessionId: sessionIdSchema,
  encoding: z.literal(PCM16_ENCODING),
  sampleRateHz: z.number().int().positive().max(384_000),
  channels: z.literal(PCM16_CHANNELS),
  language: z.literal("en"),
}) satisfies z.ZodType<StreamConfigureMessage>;

const audioFrameHeaderSchema = z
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

export const gatewayClientMessageSchema = z.discriminatedUnion("type", [configureMessageSchema, audioFrameHeaderSchema]);
export type GatewayClientMessage = z.infer<typeof gatewayClientMessageSchema>;

// ---- Gateway -> client ------------------------------------------------------------------

/** Typed reasons a gateway gives in `stream.end` before closing. */
export const GATEWAY_END_CODES = [
  "unsupported_version",
  "malformed_message",
  "invalid_configuration",
  "not_configured",
  "stale_session",
  "bad_sequence",
  "frame_too_large",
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
