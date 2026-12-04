/**
 * Panel-side bookkeeping for "Export to Reader" requests (Task 13). Pure.
 *
 * - Each request gets a new `requestId`; only the reply to the latest request is applied, so a
 *   slow earlier export can never download after a newer one or overwrite its notice.
 * - The notice is shown in the section where the user asked for the export (`origin`): the live
 *   captions, the recovery view or the opened saved transcript.
 * - Text is produced once, here, from typed outcomes.
 */
import { exportFailureText, type ExportFailure } from "../transcript/archive-view";
import type { ResumeOutcome } from "../transcript/transcript-export";

/** Where the export was requested; its result is shown there. */
export type ExportOrigin = "live" | "recovery" | "library";

export interface ExportNotice {
  readonly origin: ExportOrigin;
  readonly severity: "info" | "error";
  readonly text: string;
}

export interface ExportClientState {
  readonly nextRequestId: number;
  readonly pending: { readonly requestId: number; readonly origin: ExportOrigin; readonly documentId: string } | null;
  readonly notice: ExportNotice | null;
}

export const INITIAL_EXPORT_CLIENT: ExportClientState = { nextRequestId: 0, pending: null, notice: null };

export const EXPORT_PREPARING_TEXT = "Preparing the transcript file for Reader…";

export function beginExport(
  state: ExportClientState,
  origin: ExportOrigin,
  documentId: string,
): { readonly state: ExportClientState; readonly requestId: number } {
  const requestId = state.nextRequestId;
  return {
    requestId,
    state: {
      nextRequestId: requestId + 1,
      pending: { requestId, origin, documentId },
      notice: { origin, severity: "info", text: EXPORT_PREPARING_TEXT },
    },
  };
}

export interface ExportReadyReply {
  readonly requestId: number;
  readonly documentId: string;
  readonly fileName: string;
  readonly json: string;
  readonly resume: ResumeOutcome;
}

export interface ExportFailedReply {
  readonly requestId: number;
  readonly documentId: string;
  readonly failure: ExportFailure;
}

/**
 * Applies a ready reply. `download` is the file to save, or `null` when the reply is stale. The
 * notice assumes the download succeeds; call `downloadFailed` when it does not.
 */
export function receiveExportReady(
  state: ExportClientState,
  reply: ExportReadyReply,
): { readonly state: ExportClientState; readonly download: { readonly fileName: string; readonly json: string } | null } {
  const pending = state.pending;
  if (pending === null || pending.requestId !== reply.requestId || pending.documentId !== reply.documentId) {
    return { state, download: null };
  }
  return {
    state: { ...state, pending: null, notice: { origin: pending.origin, severity: "info", text: exportedText(reply.fileName, reply.resume) } },
    download: { fileName: reply.fileName, json: reply.json },
  };
}

export function receiveExportFailed(state: ExportClientState, reply: ExportFailedReply): ExportClientState {
  const pending = state.pending;
  if (pending === null || pending.requestId !== reply.requestId || pending.documentId !== reply.documentId) return state;
  return { ...state, pending: null, notice: { origin: pending.origin, severity: "error", text: exportFailureText(reply.failure) } };
}

/** The browser refused to create the file after a ready reply for `origin`. */
export function downloadFailed(state: ExportClientState, origin: ExportOrigin): ExportClientState {
  return { ...state, pending: null, notice: { origin, severity: "error", text: exportFailureText("download_failed") } };
}

export function exportedText(fileName: string, resume: ResumeOutcome): string {
  const base = `Exported “${fileName}” to your downloads. Choose Copy for Reader, then Paste Captions transcript in Reader. You can also import the downloaded file.`;
  switch (resume) {
    case "included":
      return `${base} Reader will offer to continue from the caption you selected.`;
    case "unavailable":
      return `${base} The caption you selected was not in the saved transcript, so the file has no resume point.`;
    case "none":
      return base;
  }
}
