/**
 * Captions-specific pieces of protocol v1 (C-2, C-3, C-4, C-12).
 *
 * The version, identifiers, sequence numbers, transcript events, `parseMessage` and the gateway
 * WebSocket contract are shared with the speech gateway and live in
 * `@accessibility/core/speech-protocol`. This module keeps only the extension's own terminal
 * reasons and runtime-message addressing.
 */
import { z } from "zod";
import type { CaptionFailure, CaptionFailureCode, TerminalReason } from "../session/session-state";

export const FAILURE_CODES = [
  "capture_denied",
  "unsupported_tab",
  "capture_unavailable",
  "socket_failed",
  "protocol_mismatch",
  "startup_failed",
  "cleanup_failed",
  "credential_required",
  "unauthorized",
  "quota_exhausted",
  "concurrency_limit",
  "gateway_busy",
  "reconnect_exhausted",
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** True when an untrusted value claims to be addressed to `target` (used to report, not to trust). */
export function isAddressedTo(raw: unknown, target: string): boolean {
  return isRecord(raw) && raw["target"] === target;
}
