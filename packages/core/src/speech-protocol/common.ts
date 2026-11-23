/**
 * Shared pieces of the Captions speech protocol v1 (C-2, C-3, C-4, C-12).
 *
 * Used by the Captions extension (runtime and gateway boundaries) and by the speech gateway.
 * Browser-free and provider-free: only Zod and plain values.
 *
 * Every message on every boundary carries `protocolVersion: 1`. Receivers parse with
 * `parseMessage`, which distinguishes an unsupported version from a malformed payload so a
 * handshake can report a typed version mismatch.
 */
import { z } from "zod";

export const PROTOCOL_VERSION = 1 as const;
export type ProtocolVersion = typeof PROTOCOL_VERSION;

export const protocolVersionSchema = z.literal(PROTOCOL_VERSION);
export const sessionIdSchema = z.string().min(1);
export const segmentIdSchema = z.string().min(1);
/** Per-session, per-direction message sequence number. See `sequence-guard.ts`. */
export const sequenceSchema = z.number().int().nonnegative();

/** Capture-relative time in seconds. */
export interface TimeRange {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/** A normalized transcript result for one segment revision. */
export type TranscriptEvent =
  | {
      readonly type: "interim";
      readonly sessionId: string;
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
      readonly range: TimeRange;
    }
  | {
      readonly type: "final";
      readonly sessionId: string;
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
      readonly range: TimeRange;
    };

/** Why a capture time range has no transcript (C-5, C-7). */
export const TRANSCRIPT_GAP_REASONS = ["buffer_overflow", "connection_lost", "provider_unavailable"] as const;
export type TranscriptGapReason = (typeof TRANSCRIPT_GAP_REASONS)[number];

/**
 * Known missing audio in capture time. Gaps are explicit transcript content: a later result is
 * never presented as continuous across one. Produced by the Captions client (audio queue
 * overflow today, reconnect loss in Task 10); not sent by the gateway in protocol v1.
 */
export interface TranscriptGapEvent {
  readonly type: "gap";
  readonly sessionId: string;
  readonly range: TimeRange;
  readonly reason: TranscriptGapReason;
}

export const timeRangeSchema = z
  .object({
    startSeconds: z.number().finite().nonnegative(),
    endSeconds: z.number().finite().nonnegative(),
  })
  .refine((range) => range.endSeconds >= range.startSeconds, "endSeconds must not precede startSeconds") satisfies z.ZodType<TimeRange>;

export const transcriptEventSchema = z.object({
  type: z.enum(["interim", "final"]),
  sessionId: sessionIdSchema,
  segmentId: segmentIdSchema,
  revision: z.number().int().nonnegative(),
  text: z.string(),
  range: timeRangeSchema,
}) satisfies z.ZodType<TranscriptEvent>;

export const transcriptGapEventSchema = z.object({
  type: z.literal("gap"),
  sessionId: sessionIdSchema,
  range: timeRangeSchema,
  reason: z.enum(TRANSCRIPT_GAP_REASONS),
}) satisfies z.ZodType<TranscriptGapEvent>;

// ---- Parsing ----------------------------------------------------------------------------

export type MessageRejection = "malformed" | "unsupported_version";

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly rejection: MessageRejection;
      /** Field paths and issue codes only; never message values (they may contain transcript text). */
      readonly detail: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Validates an untrusted message. A message whose `protocolVersion` is present but is not
 * `PROTOCOL_VERSION` is reported as `unsupported_version`; every other failure is `malformed`.
 */
export function parseMessage<T>(schema: z.ZodType<T>, raw: unknown): ParseResult<T> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  if (isRecord(raw) && "protocolVersion" in raw && raw["protocolVersion"] !== PROTOCOL_VERSION) {
    const received = raw["protocolVersion"];
    return {
      ok: false,
      rejection: "unsupported_version",
      detail: `protocolVersion ${typeof received === "number" ? String(received) : typeof received} is not ${PROTOCOL_VERSION}`,
    };
  }
  const detail = parsed.error.issues
    .map((issue) => `${issue.path.length === 0 ? "<root>" : issue.path.map(String).join(".")}: ${issue.code}`)
    .join("; ");
  return { ok: false, rejection: "malformed", detail };
}
