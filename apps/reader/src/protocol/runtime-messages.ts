/**
 * Reader extension runtime protocol v1 (Task 1 placeholder; R-1, R-3, R-10).
 *
 * Flow
 * 1. The toolbar click is handled by the service worker. It registers a one-shot open request,
 *    keyed by a random `requestId`, and opens `reader.html?request=<requestId>` in a new tab.
 * 2. The Reader page sends `reader.ready {requestId}` with `runtime.sendMessage`.
 * 3. The service worker answers once with `reader.open {requestId, sourceTabId}`, or with
 *    `reader.open-failed` when it does not hold that request (already used, evicted or lost in a
 *    service-worker restart).
 *
 * Only the request ID travels in the URL. Task 3 will add the extracted document to the
 * `reader.open` reply, which is why the payload goes through messaging and not the URL.
 * Both sides validate every message with these schemas; unknown fields are rejected.
 */
import { z } from "zod";

export const READER_PROTOCOL_VERSION = 1 as const;

const protocolVersionSchema = z.literal(READER_PROTOCOL_VERSION);
export const requestIdSchema = z.uuid();
/** The tab the user invoked Reader on, or `null` when the browser gave no tab ID. */
const sourceTabIdSchema = z.number().int().nonnegative().nullable();

export const readerReadySchema = z.strictObject({
  type: z.literal("reader.ready"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
});
export type ReaderReadyMessage = z.infer<typeof readerReadySchema>;

export const readerOpenSchema = z.strictObject({
  type: z.literal("reader.open"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  sourceTabId: sourceTabIdSchema,
});
export type ReaderOpenMessage = z.infer<typeof readerOpenSchema>;

export const OPEN_FAILED_REASONS = ["unknown_request"] as const;
export type OpenFailedReason = (typeof OPEN_FAILED_REASONS)[number];

export const readerOpenFailedSchema = z.strictObject({
  type: z.literal("reader.open-failed"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  reason: z.enum(OPEN_FAILED_REASONS),
});
export type ReaderOpenFailedMessage = z.infer<typeof readerOpenFailedSchema>;

/** Every reply the service worker may send to `reader.ready`. */
export const readerOpenReplySchema = z.discriminatedUnion("type", [readerOpenSchema, readerOpenFailedSchema]);
export type ReaderOpenReply = z.infer<typeof readerOpenReplySchema>;

export type MessageRejection = "unsupported_version" | "invalid_message";
export type ParsedMessage<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly rejection: MessageRejection };

/**
 * Validates an untrusted message. A message that carries a different `protocolVersion` is
 * reported as `unsupported_version` so a mismatched build is distinguishable from a malformed one.
 */
export function parseReaderMessage<T>(schema: z.ZodType<T>, raw: unknown): ParsedMessage<T> {
  const result = schema.safeParse(raw);
  if (result.success) return { ok: true, value: result.data };
  const version = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)["protocolVersion"] : undefined;
  if (version !== undefined && version !== READER_PROTOCOL_VERSION) return { ok: false, rejection: "unsupported_version" };
  return { ok: false, rejection: "invalid_message" };
}

/** True when an untrusted value claims to be a Reader message (used to report, not to trust). */
export function looksLikeReaderMessage(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const type = (raw as Record<string, unknown>)["type"];
  return typeof type === "string" && type.startsWith("reader.");
}
