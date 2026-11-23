import type { AccessibleDocument, DocumentBlock, DocumentDependencies } from "../documents/document";
import {
  referenceIntegrityError,
  toSafePath,
  validationError,
  type FieldPath,
  type ReferenceIntegrityError,
  type Result,
  type ValidationError,
} from "../documents/document.errors";
import { bookmarkSchema, type ParsedBookmark } from "./bookmark.schema";

/**
 * A saved position in one document. It refers to the block by identifier only, so it stays
 * resolvable while a document update preserves that block identifier (SF-4).
 *
 * Contract for Captions: only finalized transcript blocks may be bookmarked. Provisional
 * (interim) caption text is never part of an `AccessibleDocument`, so it cannot be referenced;
 * the application must not create a block just to bookmark interim text.
 */
export interface Bookmark {
  readonly id: string;
  readonly documentId: string;
  readonly blockId: string;
  /** ISO-8601 UTC timestamp. */
  readonly createdAt: string;
  /** Trimmed, non-blank, at most `BOOKMARK_LABEL_MAX_LENGTH` code points. */
  readonly label?: string;
}

export interface CreateBookmarkInput {
  readonly document: AccessibleDocument;
  readonly blockId: string;
  /** User-supplied label; surrounding whitespace is trimmed. */
  readonly label?: string;
}

/** A bookmark together with the block it currently points to. */
export interface ResolvedBookmark {
  readonly bookmark: Bookmark;
  readonly block: DocumentBlock;
  readonly blockIndex: number;
}

export type BookmarkDependencies = DocumentDependencies;
export type BookmarkError = ValidationError | ReferenceIntegrityError;
export type BookmarkResult<T> = Result<T, BookmarkError>;

/** Validates untrusted input and returns a freshly constructed, allowlisted bookmark. */
export function validateBookmark(input: unknown): Result<Bookmark, ValidationError> {
  const parsed = bookmarkSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: validationError(toSafePath(issue?.path), issue?.message ?? "The bookmark is invalid") };
  }
  return { ok: true, value: copyBookmark(parsed.data) };
}

/** Creates a bookmark on an existing block of `input.document`. */
export function createBookmark(input: CreateBookmarkInput, dependencies: BookmarkDependencies): BookmarkResult<Bookmark> {
  const now = dependencies.clock.now();
  if (!Number.isFinite(now.getTime())) {
    return { ok: false, error: validationError(["createdAt"], "The clock returned an invalid time") };
  }

  const validated = validateBookmark({
    id: dependencies.ids.next(),
    documentId: input.document.id,
    blockId: input.blockId,
    createdAt: now.toISOString(),
    ...(input.label === undefined ? {} : { label: input.label.trim() }),
  });
  if (!validated.ok) {
    return validated;
  }

  const resolved = resolveBookmark(input.document, validated.value);
  return resolved.ok ? { ok: true, value: validated.value } : resolved;
}

/**
 * Finds the block a bookmark refers to. Resolution uses only `documentId` and `blockId`, so
 * inserting or removing other blocks never changes the result. A missing document or block is
 * reported as a `ReferenceIntegrityError` whose path is relative to the bookmark.
 */
export function resolveBookmark(
  document: AccessibleDocument | undefined,
  bookmark: Bookmark,
): Result<ResolvedBookmark, ReferenceIntegrityError> {
  if (document === undefined || document.id !== bookmark.documentId) {
    return { ok: false, error: referenceIntegrityError(["documentId"], "Bookmark references a missing document") };
  }

  const blockIndex = document.blocks.findIndex((block) => block.id === bookmark.blockId);
  const block = document.blocks[blockIndex];
  if (block === undefined) {
    return { ok: false, error: referenceIntegrityError(["blockId"], "Bookmark references a missing document block") };
  }

  return { ok: true, value: { bookmark, block, blockIndex } };
}

/**
 * Checks every bookmark against `document` and reports the first invalid reference. `basePath`
 * locates the bookmark array in the caller's payload, for example `["bookmarks"]` in a bundle.
 */
export function validateBookmarkReferences(
  document: AccessibleDocument,
  bookmarks: readonly Bookmark[],
  basePath: FieldPath = [],
): Result<readonly Bookmark[], ReferenceIntegrityError> {
  for (const [index, bookmark] of bookmarks.entries()) {
    const resolved = resolveBookmark(document, bookmark);
    if (!resolved.ok) {
      return {
        ok: false,
        error: referenceIntegrityError([...basePath, index, ...resolved.error.path], resolved.error.message),
      };
    }
  }
  return { ok: true, value: bookmarks };
}

/** Reconstructs a bookmark from allowlisted fields so extra runtime properties never propagate. */
export function copyBookmark(bookmark: Bookmark | ParsedBookmark): Bookmark {
  return {
    id: bookmark.id,
    documentId: bookmark.documentId,
    blockId: bookmark.blockId,
    createdAt: bookmark.createdAt,
    ...(bookmark.label === undefined ? {} : { label: bookmark.label }),
  };
}
