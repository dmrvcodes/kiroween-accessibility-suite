/**
 * Export of a Captions transcript to Reader (Task 13; C-10, C-13, SF-10). Pure: no browser APIs.
 *
 * What the bundle contains
 * - The saved (or, for the active session, currently finalized) document: finalized caption
 *   blocks and explicit gap blocks with their source URL, source type and time range. Provisional
 *   text never has a block, so it cannot be exported (C-10).
 * - Eligible bookmarks: bookmarks of this document whose block is in the exported document.
 *   Core `createTransferBundle` would reject the whole bundle for a dangling bookmark, so
 *   ineligible ones are left out and counted instead.
 * - The optional resume target: the finalized caption selected in the recovery view (C-13). It is
 *   included only when that block is a caption of the exported document; otherwise the bundle is
 *   exported without it and the result says so (`resume: "unavailable"`).
 * - No preferences. Captions' display preferences (caption size and colour pairs) are not the
 *   shared reading profile, and Reader ignores bundle preferences on import anyway.
 * - Nothing else: core `createTransferBundle` copies allowlisted fields only, so credentials,
 *   access codes, audio and diagnostic data cannot be added by accident.
 *
 * Block order is the document order, which is capture order (Captions Task 8). The bundle does
 * not re-sort: mapped captions carry video seconds and gaps carry capture seconds (Task 12), and
 * the persisted document no longer has capture ranges for mapped captions. Reader keeps the
 * exported order for such mixed documents.
 *
 * Size: the serialized UTF-8 JSON must not exceed `MAX_EXPORT_BYTES`, the size Reader imports
 * (5 MB). A larger transcript is refused with `too_large` rather than producing a file Reader
 * would reject.
 */
import {
  createTransferBundle,
  serializeTransferBundle,
  type AccessibleDocument,
  type Bookmark,
  type TransferBundleV1,
} from "@accessibility/core";

/** Largest bundle Reader imports: 5 MB (5 × 1024 × 1024 bytes), same as Reader's `MAX_IMPORT_FILE_BYTES`. */
export const MAX_EXPORT_BYTES = 5 * 1024 * 1024;

/** Longest title part of an export file name. */
export const MAX_FILE_NAME_TITLE_LENGTH = 40;

/** Whether the bundle carries the requested resume target. */
export const RESUME_OUTCOMES = ["included", "none", "unavailable"] as const;
export type ResumeOutcome = (typeof RESUME_OUTCOMES)[number];

export interface TransferExport {
  readonly bundle: TransferBundleV1;
  readonly json: string;
  readonly byteLength: number;
  readonly fileName: string;
  /** `none`: no resume target was requested; `unavailable`: requested but not in the document. */
  readonly resume: ResumeOutcome;
  /** Bookmarks of the document left out because their block is not in the export. */
  readonly omittedBookmarkCount: number;
}

export type TransferExportFailure = "invalid_document" | "too_large";

export type TransferExportResult =
  | { readonly ok: true; readonly value: TransferExport }
  | { readonly ok: false; readonly failure: TransferExportFailure; readonly byteLength?: number };

export interface TransferExportInput {
  readonly document: AccessibleDocument;
  readonly bookmarks: readonly Bookmark[];
  /** Block ID of the selected finalized caption, when exporting from the recovery view. */
  readonly resumeBlockId?: string | undefined;
  readonly exportedAt: Date;
  readonly maxBytes?: number;
}

export function buildTransferExport(input: TransferExportInput): TransferExportResult {
  const { document } = input;
  const blockIds = new Set(document.blocks.map((block) => block.id));
  const own = input.bookmarks.filter((bookmark) => bookmark.documentId === document.id);
  const eligible = own.filter((bookmark) => blockIds.has(bookmark.blockId));
  const resumeBlock =
    input.resumeBlockId === undefined ? undefined : document.blocks.find((block) => block.id === input.resumeBlockId);
  const resume: ResumeOutcome =
    input.resumeBlockId === undefined ? "none" : resumeBlock?.kind === "caption" ? "included" : "unavailable";

  const created = createTransferBundle({
    exportedAt: input.exportedAt.toISOString(),
    sourceApp: "captions",
    document,
    bookmarks: eligible,
    ...(resume === "included" && resumeBlock !== undefined ? { resumeTarget: { blockId: resumeBlock.id } } : {}),
  });
  if (!created.ok) return { ok: false, failure: "invalid_document" };
  const serialized = serializeTransferBundle(created.value);
  if (!serialized.ok) return { ok: false, failure: "invalid_document" };
  const byteLength = utf8ByteLength(serialized.value);
  if (byteLength > (input.maxBytes ?? MAX_EXPORT_BYTES)) return { ok: false, failure: "too_large", byteLength };
  return {
    ok: true,
    value: {
      bundle: created.value,
      json: serialized.value,
      byteLength,
      fileName: exportFileName(document.title, input.exportedAt),
      resume,
      omittedBookmarkCount: own.length - eligible.length,
    },
  };
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Captions titles are "Captions — <page title> — <YYYY-MM-DD HH:MM> UTC" (Task 11). */
const CAPTIONS_TITLE = /^Captions — (.*) — (?:\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC|unknown time)$/u;

/**
 * `captions-<YYYY-MM-DD>-<short title>.kiro.json`, using only `a-z`, `0-9`, `-` and `.`, so the
 * name is valid on every desktop file system and cannot contain a path. The date is the UTC
 * export date. The short title is the page part of the transcript title, lower case, with
 * accents removed and every other character run replaced by one hyphen, at most
 * `MAX_FILE_NAME_TITLE_LENGTH` characters; "transcript" when nothing is left.
 */
export function exportFileName(title: string, exportedAt: Date): string {
  const date = Number.isFinite(exportedAt.getTime()) ? exportedAt.toISOString().slice(0, 10) : "undated";
  const page = CAPTIONS_TITLE.exec(title)?.[1] ?? title;
  const slug = page
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, MAX_FILE_NAME_TITLE_LENGTH)
    .replace(/^-+|-+$/gu, "");
  return `captions-${date}-${slug === "" ? "transcript" : slug}.kiro.json`;
}

/** Every file name `exportFileName` can produce. Used to validate the name crossing to the panel. */
export const EXPORT_FILE_NAME_PATTERN = /^captions-(?:\d{4}-\d{2}-\d{2}|undated)-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.kiro\.json$/u;
