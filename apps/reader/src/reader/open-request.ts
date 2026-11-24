/**
 * Reader page side of the open handshake (see protocol/runtime-messages.ts). Pure apart from the
 * injected `send` port, so it is tested without a browser.
 */
import {
  READER_PROTOCOL_VERSION,
  parseReaderMessage,
  readerOpenReplySchema,
  requestIdSchema,
  type ReaderContent,
  type ReaderReadyMessage,
} from "../protocol/runtime-messages";
import type { ExtractionError } from "../extraction/contract";

export const OPEN_FAILURES = ["unknown_request", "no_response", "unsupported_version", "invalid_response"] as const;
export type OpenFailure = (typeof OPEN_FAILURES)[number];

export type ReaderPageState =
  | { readonly status: "loading" }
  /** Opened without a request (for example typed into the address bar). Not an error. */
  | { readonly status: "direct" }
  /** Opened at `reader.html?document=<id>` (reload or restart of a saved document, R-7). */
  | { readonly status: "saved"; readonly documentId: string }
  | { readonly status: "opened"; readonly sourceTabId: number | null; readonly content: ReaderContent }
  | { readonly status: "failed"; readonly failure: OpenFailure };

export const REQUEST_PARAM = "request";
export const DOCUMENT_PARAM = "document";
const SAVED_DOCUMENT_ID_MAX_LENGTH = 200;

/** Reads a saved document ID from the query string; `null` when absent, blank or too long. */
export function readSavedDocumentId(search: string): string | null {
  const value = new URLSearchParams(search).get(DOCUMENT_PARAM);
  if (value === null || value.trim() === "" || value.length > SAVED_DOCUMENT_ID_MAX_LENGTH) return null;
  return value;
}

/** Query string that reopens a saved document on reload, or `""` for the saved-documents list. */
export function readerSearch(documentId: string | null): string {
  return documentId === null ? "" : `?${new URLSearchParams({ [DOCUMENT_PARAM]: documentId }).toString()}`;
}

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
  if (requestId === null) {
    const documentId = readSavedDocumentId(search);
    return documentId === null ? { status: "direct" } : { status: "saved", documentId };
  }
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
  return { status: "opened", sourceTabId: reply.sourceTabId, content: reply.content };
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

const RETRY = "Then choose the Reader toolbar button again.";

/** User-facing text for each extraction failure (R-1: recoverable, with guidance). */
export function extractionFailureText(error: ExtractionError): string {
  switch (error) {
    case "unsupported_page":
      return "Reader cannot read this kind of page. Browser pages, extension stores, local files, PDF viewers and other non-web pages are not supported. Open the lesson as an http or https web page, then choose the Reader toolbar button again.";
    case "injection_failed":
      return `The browser did not let Reader read this tab. Reload the lesson page and wait until it finishes loading. ${RETRY}`;
    case "no_readable_content":
      return `Reader found no readable text on this page. Select the text you want to read, or open the article itself rather than a list or start page. ${RETRY}`;
    case "content_too_large":
      return `This page has more text than Reader can open at once. Select the part you want to read. ${RETRY}`;
    case "sanitization_failed":
      return `Reader could not safely clean this page's content, so nothing was opened. Select a smaller part of the text. ${RETRY}`;
    case "extraction_failed":
      return `Reader could not read this page's content in time or hit an unexpected page structure. Reload the page or select the text you want to read. ${RETRY}`;
    case "invalid_payload":
      return `Reader received content it could not verify and discarded it. Reload the page. ${RETRY}`;
  }
}
