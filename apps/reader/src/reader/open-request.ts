/**
 * Reader page side of the open handshake (see protocol/runtime-messages.ts). Pure apart from the
 * injected `send` port, so it is tested without a browser.
 */
import {
  READER_PROTOCOL_VERSION,
  parseReaderMessage,
  readerOpenReplySchema,
  requestIdSchema,
  type ReaderReadyMessage,
} from "../protocol/runtime-messages";

export const OPEN_FAILURES = ["unknown_request", "no_response", "unsupported_version", "invalid_response"] as const;
export type OpenFailure = (typeof OPEN_FAILURES)[number];

export type ReaderPageState =
  | { readonly status: "loading" }
  /** Opened without a request (for example typed into the address bar). Not an error. */
  | { readonly status: "direct" }
  | { readonly status: "opened"; readonly sourceTabId: number | null }
  | { readonly status: "failed"; readonly failure: OpenFailure };

export const REQUEST_PARAM = "request";

/** Reads the request ID from the page's query string; `null` when absent or malformed. */
export function readRequestId(search: string): string | null {
  const value = new URLSearchParams(search).get(REQUEST_PARAM);
  const parsed = requestIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export async function resolveOpenRequest(
  search: string,
  send: (message: ReaderReadyMessage) => Promise<unknown>,
): Promise<ReaderPageState> {
  const requestId = readRequestId(search);
  if (requestId === null) return { status: "direct" };
  let raw: unknown;
  try {
    raw = await send({ type: "reader.ready", protocolVersion: READER_PROTOCOL_VERSION, requestId });
  } catch {
    // The service worker did not answer (no listener, or it stopped). Shown to the user below.
    return { status: "failed", failure: "no_response" };
  }
  if (raw === undefined) return { status: "failed", failure: "no_response" };
  const parsed = parseReaderMessage(readerOpenReplySchema, raw);
  if (!parsed.ok) {
    return { status: "failed", failure: parsed.rejection === "unsupported_version" ? "unsupported_version" : "invalid_response" };
  }
  const reply = parsed.value;
  if (reply.requestId !== requestId) return { status: "failed", failure: "invalid_response" };
  if (reply.type === "reader.open-failed") return { status: "failed", failure: reply.reason };
  return { status: "opened", sourceTabId: reply.sourceTabId };
}

const REOPEN = "Go to the lesson page and choose the Reader toolbar button again.";

/** User-facing text for each failure, converted once near the UI. */
export function openFailureText(failure: OpenFailure): string {
  switch (failure) {
    case "unknown_request":
      return `This Reader tab's opening request is no longer available (it was already used or Reader restarted). ${REOPEN}`;
    case "no_response":
      return `Reader's background service did not respond. ${REOPEN}`;
    case "unsupported_version":
      return `This Reader page and its background service are from different versions. Reload the extension, then try again.`;
    case "invalid_response":
      return `Reader received an unexpected reply and ignored it. ${REOPEN}`;
  }
}
