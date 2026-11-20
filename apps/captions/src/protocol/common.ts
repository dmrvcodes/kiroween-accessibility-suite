/**
 * Shared pieces of the Captions protocol v1 (C-2, C-3, C-4, C-12).
 *
 * Every message on every boundary carries `protocolVersion: 1`. Receivers parse with
 * `parseMessage`, which distinguishes an unsupported version from a malformed payload so the
 * gateway handshake can report a typed `protocol_mismatch` failure.
 */
import { z } from "zod";
import type { CaptionFailure, CaptionFailureCode, TerminalReason } from "../session/session-state";
import type { TimeRange, TranscriptEvent } from "../transcript/live-transcript";

export const PROTOCOL_VERSION = 1 as const;
export type ProtocolVersion = typeof PROTOCOL_VERSION;

export const protocolVersionSchema = z.literal(PROTOCOL_VERSION);
export const sessionIdSchema = z.string().min(1);
export const segmentIdSchema = z.string().min(1);
/** Per-session, per-direction message sequence number. See `sequence-guard.ts`. */
export const sequenceSchema = z.number().int().nonnegative();

export const FAILURE_CODES = [
  "capture_denied",
  "unsupported_tab",
  "capture_unavailable",
  "socket_failed",
  "protocol_mismatch",
  "startup_failed",
  "cleanup_failed",
] as const satisfies readonly CaptionFailureCode[];

// Compile-time check that FAILURE_CODES lists every CaptionFailureCode.
type MissingFailureCode = Exclude<CaptionFailureCode, (typeof FAILURE_CODES)[number]>;
const failureCodesComplete: [MissingFailureCode] extends [never] ? true : false = true;
void failureCodesComplete;

export const failureSchema = z.object({
  code: z.enum(FAILURE_CODES),
  diagnostic: z.string(),
}) satisfies z.ZodType<CaptionFailure>;

export const terminalReasonSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user_stop") }),
  z.object({ kind: z.literal("tab_closed") }),
  z.object({ kind: z.literal("capture_ended") }),
  z.object({ kind: z.literal("error"), failure: failureSchema }),
]) satisfies z.ZodType<TerminalReason>;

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

/** True when an untrusted value claims to be addressed to `target` (used to report, not to trust). */
export function isAddressedTo(raw: unknown, target: string): boolean {
  return isRecord(raw) && raw["target"] === target;
}
