/**
 * Reading a transfer bundle file chosen by the user (R-8, SF-10). Pure apart from `Blob.text()`.
 *
 * - The size is checked before the file is read (`MAX_IMPORT_FILE_BYTES`, 5 MB). A 20-minute
 *   Captions transcript is far smaller; the limit only keeps a wrong file from being parsed.
 * - The file is read as UTF-8 text (a leading byte-order mark is ignored), parsed as JSON and
 *   validated completely by core `validateTransferBundle` (schema, block IDs, time ranges,
 *   bookmark and resume-target references) before anything is written.
 * - Errors are typed. Their text never repeats file content: a validation problem names only the
 *   location, built from an allowlist of schema field names.
 */
import { validateTransferBundle, type AccessibleDocument, type DocumentBlock, type FieldPath, type TransferBundleV1 } from "@accessibility/core";

/** Largest bundle file Reader reads: 5 MB (5 × 1024 × 1024 bytes). */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

export type ImportFileError =
  | { readonly kind: "too_large"; readonly bytes: number }
  | { readonly kind: "unreadable" }
  | { readonly kind: "not_json" }
  | { readonly kind: "unsupported_version"; readonly schemaVersion: number }
  | { readonly kind: "invalid"; readonly location: string }
  | { readonly kind: "broken_reference"; readonly location: string };

export type ReadBundleResult = { readonly ok: true; readonly bundle: TransferBundleV1 } | { readonly ok: false; readonly error: ImportFileError };

/** The parts of a `File` Reader uses. */
export type BundleFile = Pick<Blob, "size" | "text">;

export async function readBundleFile(file: BundleFile): Promise<ReadBundleResult> {
  if (file.size > MAX_IMPORT_FILE_BYTES) return { ok: false, error: { kind: "too_large", bytes: file.size } };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: { kind: "unreadable" } };
  }
  return parseBundleText(text);
}

export function parseBundleText(text: string): ReadBundleResult {
  let json: unknown;
  try {
    json = JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text) as unknown;
  } catch {
    return { ok: false, error: { kind: "not_json" } };
  }
  const validated = validateTransferBundle(json);
  if (!validated.ok) {
    const { error } = validated;
    switch (error.kind) {
      case "UnsupportedSchemaError":
        return { ok: false, error: { kind: "unsupported_version", schemaVersion: error.schemaVersion } };
      case "ReferenceIntegrityError":
        return { ok: false, error: { kind: "broken_reference", location: describeFieldPath(error.path) } };
      case "ValidationError":
        return { ok: false, error: { kind: "invalid", location: describeFieldPath(error.path) } };
    }
  }
  return { ok: true, bundle: inChronologicalOrder(validated.value) };
}

// Field names of the bundle schema. Any other segment is shown as "…", so a payload-controlled
// key can never appear in the message.
const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  "format",
  "schemaVersion",
  "exportedAt",
  "sourceApp",
  "document",
  "id",
  "title",
  "createdAt",
  "updatedAt",
  "blocks",
  "kind",
  "text",
  "source",
  "sourceUrl",
  "sourceType",
  "startSeconds",
  "endSeconds",
  "level",
  "links",
  "href",
  "bookmarks",
  "documentId",
  "blockId",
  "label",
  "preferences",
  "fontScale",
  "lineHeight",
  "theme",
  "reduceMotion",
  "resumeTarget",
]);

/** A safe, readable location such as `document.blocks[3].startSeconds`, or "the file" for the root. */
export function describeFieldPath(path: FieldPath): string {
  let location = "";
  for (const segment of path.slice(0, 8)) {
    if (typeof segment === "number") location += Number.isSafeInteger(segment) && segment >= 0 ? `[${segment}]` : "[…]";
    else location += `${location === "" ? "" : "."}${KNOWN_FIELDS.has(segment) ? segment : "…"}`;
  }
  return location === "" ? "the file" : location;
}

/**
 * Captions documents are kept in chronological order. Captions already writes blocks sorted by
 * capture start, then end, with a gap before a caption of the same range. Reader re-sorts only
 * when every block carries a time range in one time base (all `transcript` capture times, or all
 * `media` video times), with a stable sort so equal ranges keep their exported order. A document
 * that mixes capture and video times (Captions Task 12 maps some captions to video time) is kept
 * in its exported order, because those numbers are not comparable. Block IDs never change.
 */
export function inChronologicalOrder(bundle: TransferBundleV1): TransferBundleV1 {
  if (bundle.sourceApp !== "captions") return bundle;
  const blocks = chronologicalBlocks(bundle.document);
  return blocks === bundle.document.blocks ? bundle : { ...bundle, document: { ...bundle.document, blocks } };
}

function chronologicalBlocks(document: AccessibleDocument): readonly DocumentBlock[] {
  const { blocks } = document;
  const [first] = blocks;
  if (first === undefined) return blocks;
  const timeBase = first.source.sourceType;
  const timed = blocks.every(
    (block) => block.source.sourceType === timeBase && block.source.startSeconds !== undefined && block.source.endSeconds !== undefined,
  );
  if (!timed || timeBase === "web-page") return blocks;
  const sorted = blocks
    .map((block, index) => ({ block, index }))
    .sort(
      (a, b) =>
        (a.block.source.startSeconds ?? 0) - (b.block.source.startSeconds ?? 0) ||
        (a.block.source.endSeconds ?? 0) - (b.block.source.endSeconds ?? 0) ||
        a.index - b.index,
    )
    .map(({ block }) => block);
  return sorted.every((block, index) => block === blocks[index]) ? blocks : sorted;
}

const MEGABYTE = 1024 * 1024;

/** User-facing text for a file that was not imported. Always says that nothing was changed. */
export function importFileErrorText(error: ImportFileError): string {
  const unchanged = "Nothing was imported and your saved documents are unchanged.";
  switch (error.kind) {
    case "too_large":
      return `This file is ${(error.bytes / MEGABYTE).toFixed(1)} MB. Reader imports files up to ${MAX_IMPORT_FILE_BYTES / MEGABYTE} MB, so it did not read it. ${unchanged} Choose a transcript file exported by Captions.`;
    case "unreadable":
      return `Reader could not read this file. ${unchanged} Check that the file is still available, then try again.`;
    case "not_json":
      return `This file is not a Captions transcript: it is not a JSON file. ${unchanged} Choose the .json file exported by Captions.`;
    case "unsupported_version":
      return error.schemaVersion > 1
        ? `This transcript was made by a newer version of Captions or Reader (format version ${error.schemaVersion}). ${unchanged} Update Reader, then import it again.`
        : `This transcript uses an unsupported format version (${error.schemaVersion}). ${unchanged}`;
    case "invalid":
      return `This file is not a valid Captions transcript (problem at ${error.location}). It may be damaged or edited. ${unchanged} Export the transcript from Captions again.`;
    case "broken_reference":
      return `This transcript file is damaged: a bookmark or the resume point refers to a part of the transcript that is not in the file (at ${error.location}). ${unchanged} Export the transcript from Captions again.`;
  }
}
