/**
 * Reader's saved documents and bookmarks (R-7) over the shared Dexie repositories in Reader's own
 * IndexedDB database (`kiroween-reader`). Every operation returns a typed result; nothing throws.
 * User-facing text is produced once, near the UI, by `libraryFailureText`.
 *
 * Documents are immutable snapshots. Each extraction creates a new document ID, so saving a page
 * twice stores two documents; saving the same open document again replaces it with an equal copy.
 */
import {
  createBookmark,
  type AccessibleDocument,
  type Bookmark,
  type Clock,
  type DomainError,
  type IdGenerator,
} from "@accessibility/core";
import type { ApplicationStorage, RepositoryError } from "@accessibility/browser";
import { reportError } from "../diagnostics";

export type LibraryOperation =
  | "save-document"
  | "list-documents"
  | "open-document"
  | "delete-document"
  | "add-bookmark"
  | "list-bookmarks"
  | "delete-bookmark";

export interface LibraryFailure {
  readonly operation: LibraryOperation;
  /** Storage errors (`PersistenceError`, `StorageQuotaError`) or core domain errors. */
  readonly error: RepositoryError | DomainError;
}

export type LibraryResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: LibraryFailure };

/** What the saved-documents list shows for one document. */
export interface SavedDocumentSummary {
  readonly id: string;
  readonly title: string;
  /** Host name of the first block's source, or `null` when it cannot be parsed. */
  readonly sourceHost: string | null;
  /** ISO-8601 UTC time the document was saved (its `updatedAt`). */
  readonly savedAt: string;
  readonly blockCount: number;
}

export interface ReaderLibrary {
  /** Stores a copy of `document` with `updatedAt` set to the save time and returns that copy. */
  saveDocument(document: AccessibleDocument): Promise<LibraryResult<AccessibleDocument>>;
  /** Saved documents, most recently saved first. */
  listDocuments(): Promise<LibraryResult<readonly SavedDocumentSummary[]>>;
  /** `undefined` when no saved document has this ID. */
  getDocument(documentId: string): Promise<LibraryResult<AccessibleDocument | undefined>>;
  /** Deletes the document and all of its bookmarks in one transaction. */
  deleteDocument(documentId: string): Promise<LibraryResult<void>>;
  /** Creates a bookmark on `blockId` of a saved `document`; an empty label means no label. */
  addBookmark(document: AccessibleDocument, blockId: string, label: string): Promise<LibraryResult<Bookmark>>;
  /** Bookmarks of one document, oldest first. */
  listBookmarks(documentId: string): Promise<LibraryResult<readonly Bookmark[]>>;
  deleteBookmark(bookmarkId: string): Promise<LibraryResult<void>>;
}

export interface ReaderLibraryDependencies {
  readonly storage: Pick<ApplicationStorage, "documents" | "bookmarks">;
  readonly clock: Clock;
  /** Bookmark IDs. */
  readonly ids: IdGenerator;
}

export function createReaderLibrary({ storage, clock, ids }: ReaderLibraryDependencies): ReaderLibrary {
  return {
    async saveDocument(document) {
      const savedAt = clock.now();
      // Keep the extraction time when the clock is behind it, so updatedAt never precedes createdAt.
      const updatedAt = Number.isFinite(savedAt.getTime()) && savedAt.toISOString() > document.createdAt ? savedAt.toISOString() : document.createdAt;
      const saved = await storage.documents.put({ ...document, updatedAt });
      return saved.ok ? { ok: true, value: saved.value.document } : fail("save-document", saved.error);
    },
    async listDocuments() {
      const listed = await storage.documents.list();
      return listed.ok ? { ok: true, value: listed.value.map(summarize) } : fail("list-documents", listed.error);
    },
    async getDocument(documentId) {
      const found = await storage.documents.get(documentId);
      return found.ok ? found : fail("open-document", found.error);
    },
    async deleteDocument(documentId) {
      const removed = await storage.documents.remove(documentId);
      return removed.ok ? removed : fail("delete-document", removed.error);
    },
    async addBookmark(document, blockId, label) {
      const trimmed = label.trim();
      const created = createBookmark({ document, blockId, ...(trimmed === "" ? {} : { label: trimmed }) }, { clock, ids });
      if (!created.ok) return fail("add-bookmark", created.error);
      const stored = await storage.bookmarks.put(created.value);
      return stored.ok ? stored : fail("add-bookmark", stored.error);
    },
    async listBookmarks(documentId) {
      const listed = await storage.bookmarks.listByDocument(documentId);
      return listed.ok ? listed : fail("list-bookmarks", listed.error);
    },
    async deleteBookmark(bookmarkId) {
      const removed = await storage.bookmarks.remove(bookmarkId);
      return removed.ok ? removed : fail("delete-bookmark", removed.error);
    },
  };
}

function fail(operation: LibraryOperation, error: RepositoryError | DomainError): { readonly ok: false; readonly failure: LibraryFailure } {
  // Error kind and safe message only; never document text.
  reportError(`library.${operation}`, new Error(`${error.kind}: ${error.message}`));
  return { ok: false, failure: { operation, error } };
}

function summarize(document: AccessibleDocument): SavedDocumentSummary {
  return {
    id: document.id,
    title: document.title,
    sourceHost: sourceHost(document),
    savedAt: document.updatedAt,
    blockCount: document.blocks.length,
  };
}

function sourceHost(document: AccessibleDocument): string | null {
  const url = document.blocks[0]?.source.sourceUrl;
  if (url === undefined) return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    // Stored URLs are validated as http(s); an unparsable one just shows no host.
    return null;
  }
}

const ACTION: Record<LibraryOperation, string> = {
  "save-document": "save this document",
  "list-documents": "list your saved documents",
  "open-document": "open the saved document",
  "delete-document": "delete the document",
  "add-bookmark": "add the bookmark",
  "list-bookmarks": "read this document's bookmarks",
  "delete-bookmark": "delete the bookmark",
};

/** User-facing text for a library failure, with guidance (converted once, near the UI). */
export function libraryFailureText({ operation, error }: LibraryFailure): string {
  const kept = operation === "save-document" ? " The document is still open here." : "";
  switch (error.kind) {
    case "StorageQuotaError":
      return `Reader could not ${ACTION[operation]} because browser storage is full.${kept} Delete saved documents you no longer need or free up browser storage, then try again.`;
    case "PersistenceError":
      return `Reader could not ${ACTION[operation]} because local storage failed. Previously saved data is unchanged.${kept} Try again; if it keeps failing, restart the browser.`;
    case "ReferenceIntegrityError":
      return `Reader could not ${ACTION[operation]} because its block is not in the saved document. Save the document again, then try again.`;
    case "ValidationError":
    case "UnsupportedSchemaError":
      return operation === "save-document" || operation === "add-bookmark"
        ? `Reader could not ${ACTION[operation]} because it did not pass validation.${kept}`
        : `Reader could not ${ACTION[operation]} because saved data is damaged or from an unsupported version.`;
  }
}
