/**
 * Panel-side bookkeeping for saved-transcript requests (Task 11). Pure.
 *
 * Stale-response guard: every request gets a new `requestId`; only the reply to the latest
 * request is applied, and only while it is for the document the user still has open. A reply
 * to a superseded request (for example an older Refresh) or to a transcript the user has
 * closed is dropped, so an earlier document can never replace a newer one.
 */
import type { ArchiveFailure, ArchiveOperation, OpenedTranscript } from "../transcript/archive-view";
import { archiveFailureText } from "../transcript/archive-view";

export interface ArchiveNotice {
  readonly severity: "info" | "error";
  readonly text: string;
}

export interface ArchiveClientState {
  readonly nextRequestId: number;
  readonly pending: { readonly requestId: number; readonly operation: ArchiveOperation; readonly documentId: string } | null;
  /** The document the user asked to see; `null` when no transcript is open. */
  readonly openDocumentId: string | null;
  readonly opened: OpenedTranscript | null;
  readonly notice: ArchiveNotice | null;
}

export const INITIAL_ARCHIVE_CLIENT: ArchiveClientState = {
  nextRequestId: 0,
  pending: null,
  openDocumentId: null,
  opened: null,
  notice: null,
};

export interface TranscriptReply {
  readonly requestId: number;
  readonly operation: ArchiveOperation;
  readonly transcript: OpenedTranscript;
}

export interface FailureReply {
  readonly requestId: number;
  readonly operation: ArchiveOperation;
  readonly documentId: string;
  readonly failure: ArchiveFailure;
}

export function beginRequest(
  state: ArchiveClientState,
  operation: ArchiveOperation,
  documentId: string,
): { readonly state: ArchiveClientState; readonly requestId: number } {
  const requestId = state.nextRequestId;
  return {
    requestId,
    state: {
      ...state,
      nextRequestId: requestId + 1,
      pending: { requestId, operation, documentId },
      openDocumentId: operation === "open" ? documentId : state.openDocumentId,
      notice: null,
    },
  };
}

export function receiveTranscript(state: ArchiveClientState, reply: TranscriptReply): ArchiveClientState {
  if (!isCurrent(state, reply.requestId, reply.transcript.document.id)) return state;
  const text =
    reply.operation === "add-bookmark" ? "Bookmark added." : reply.operation === "remove-bookmark" ? "Bookmark removed." : null;
  return { ...state, pending: null, opened: reply.transcript, notice: text === null ? null : { severity: "info", text } };
}

export function receiveFailure(state: ArchiveClientState, reply: FailureReply): ArchiveClientState {
  if (!isCurrent(state, reply.requestId, reply.documentId)) return state;
  const notice: ArchiveNotice = { severity: "error", text: archiveFailureText(reply.operation, reply.failure) };
  // A failed open keeps whatever was shown before; nothing else is opened in its place.
  const openDocumentId = reply.operation === "open" && state.opened?.document.id !== reply.documentId ? (state.opened?.document.id ?? null) : state.openDocumentId;
  return { ...state, pending: null, openDocumentId, notice };
}

export function closeTranscript(state: ArchiveClientState): ArchiveClientState {
  return { ...state, pending: null, openDocumentId: null, opened: null, notice: null };
}

function isCurrent(state: ArchiveClientState, requestId: number, documentId: string): boolean {
  return state.pending !== null && state.pending.requestId === requestId && state.openDocumentId === documentId;
}
