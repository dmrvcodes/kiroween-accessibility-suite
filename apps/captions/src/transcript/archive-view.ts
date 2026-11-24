/**
 * What the side panel learns about locally saved transcripts (C-7, C-8). Pure types and text.
 *
 * The service worker owns persistence (`transcript-archive.ts`); the panel only renders these
 * values. A full document travels only in an `OpenedTranscript`, sent on demand, never in the
 * frequent session snapshot.
 */
import type { AccessibleDocument, Bookmark } from "@accessibility/core";

/** Listed sessions carried in one archive snapshot; older ones are counted, not sent. */
export const MAX_LISTED_SESSIONS = 50;

/**
 * - `active`: the current capture session; its saved copy trails the live view by at most the
 *   save delay.
 * - `completed`: the session ended through Stop, a failure, reconnect exhaustion, tab close or
 *   capture end, and its last finalized content was written.
 * - `interrupted`: the service worker restarted (browser or extension restart) while the session
 *   was active, so captions after the last saved block were not kept.
 */
export const SAVED_SESSION_STATUSES = ["active", "completed", "interrupted"] as const;
export type SavedSessionStatus = (typeof SAVED_SESSION_STATUSES)[number];

export interface SavedSessionSummary {
  readonly documentId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly captionCount: number;
  readonly gapCount: number;
  /** Capture end time of the last saved block, in seconds; 0 when the document is empty. */
  readonly lastEndSeconds: number;
  readonly status: SavedSessionStatus;
}

/** Typed persistence problems, converted to text once, in the panel. */
export const ARCHIVE_ISSUES = ["persistence_error", "storage_quota_exceeded", "invalid_document"] as const;
export type ArchiveIssue = (typeof ARCHIVE_ISSUES)[number];

export interface ArchiveView {
  /** Most recently updated first. */
  readonly sessions: readonly SavedSessionSummary[];
  readonly omittedSessionCount: number;
  /** The last attempt to save the current (or last) session failed. Capture is not affected. */
  readonly saveIssue: ArchiveIssue | null;
  /** Saved sessions could not be listed. */
  readonly listIssue: ArchiveIssue | null;
}

export const EMPTY_ARCHIVE_VIEW: ArchiveView = { sessions: [], omittedSessionCount: 0, saveIssue: null, listIssue: null };

export interface OpenedTranscript {
  readonly document: AccessibleDocument;
  /** Bookmarks of `document`, ordered by creation time. */
  readonly bookmarks: readonly Bookmark[];
  readonly status: SavedSessionStatus;
}

export const ARCHIVE_OPERATIONS = ["open", "add-bookmark", "remove-bookmark"] as const;
export type ArchiveOperation = (typeof ARCHIVE_OPERATIONS)[number];

/** Why an archive request failed: a storage issue, or a request the archive refuses. */
export const ARCHIVE_FAILURES = [...ARCHIVE_ISSUES, "not_found", "not_bookmarkable", "invalid_label"] as const;
export type ArchiveFailure = (typeof ARCHIVE_FAILURES)[number];

/**
 * Why an export to Reader failed (Task 13): a storage issue, a missing transcript, a document
 * that did not validate, a bundle over Reader's 5 MB import limit, or (in the panel) a browser
 * that did not create the file.
 */
export const EXPORT_FAILURES = [...ARCHIVE_ISSUES, "not_found", "too_large", "download_failed"] as const;
export type ExportFailure = (typeof EXPORT_FAILURES)[number];

export function exportFailureText(failure: ExportFailure): string {
  const notExported = "The transcript was not exported.";
  switch (failure) {
    case "not_found":
      return `This transcript is no longer saved on this computer. ${notExported}`;
    case "too_large":
      return `This transcript is larger than 5 MB, the largest file Reader imports. ${notExported}`;
    case "invalid_document":
      return `The transcript did not pass validation. ${notExported}`;
    case "persistence_error":
      return `The transcript could not be read from this computer. ${notExported} Try again.`;
    case "storage_quota_exceeded":
      return `Browser storage is full, so the latest captions could not be read. ${notExported} Free browser storage, then try again.`;
    case "download_failed":
      return "The browser did not create the transcript file. Try again.";
  }
}

const SAVE_ISSUE_TEXT: Readonly<Record<ArchiveIssue, string>> = {
  persistence_error:
    "The transcript could not be saved on this computer. Captions continue, and Captions tries again with the next final caption.",
  storage_quota_exceeded:
    "The transcript could not be saved because browser storage is full. Captions continue. Free browser storage to keep this transcript.",
  invalid_document: "The transcript could not be saved because it did not pass validation. Captions continue.",
};

export function saveIssueText(issue: ArchiveIssue): string {
  return SAVE_ISSUE_TEXT[issue];
}

export function listIssueText(issue: ArchiveIssue): string {
  return issue === "invalid_document"
    ? "A saved transcript is damaged, so saved transcripts cannot be listed."
    : "Saved transcripts could not be read from this computer.";
}

export function archiveFailureText(operation: ArchiveOperation, failure: ArchiveFailure): string {
  switch (failure) {
    case "not_found":
      return "This transcript is no longer saved on this computer.";
    case "not_bookmarkable":
      return "Only finalized captions can be bookmarked. Provisional text and gaps cannot be bookmarked.";
    case "invalid_label":
      return "The bookmark label is too long. Use at most 200 characters.";
    case "storage_quota_exceeded":
      return "Browser storage is full, so the change was not saved.";
    case "invalid_document":
      return "The saved transcript is damaged and cannot be shown.";
    case "persistence_error":
      return operation === "open"
        ? "The transcript could not be read from this computer. Try again."
        : "The bookmark change could not be saved. Try again.";
  }
}
