import {
  copyBookmark,
  resolveBookmark,
  validateBookmark,
  validateDocument,
  type AccessibleDocument,
  type Bookmark,
} from "@accessibility/core";
import type { ApplicationDatabase } from "./database";
import { runStorageOperation, type RepositoryResult } from "./storage.errors";

export interface BookmarkRepository {
  /**
   * Validates the bookmark and stores it if its document and block exist in this database.
   * Saving the same bookmark again leaves the same readable state.
   */
  put(bookmark: Bookmark): Promise<RepositoryResult<Bookmark>>;
  /** Bookmarks of one document, ordered by `createdAt`, then `id`. */
  listByDocument(documentId: string): Promise<RepositoryResult<readonly Bookmark[]>>;
  /** Bookmarks on one block, ordered by `createdAt`, then `id`. */
  listByBlock(documentId: string, blockId: string): Promise<RepositoryResult<readonly Bookmark[]>>;
  remove(bookmarkId: string): Promise<RepositoryResult<void>>;
}

export function createDexieBookmarkRepository(database: ApplicationDatabase): BookmarkRepository {
  return {
    put: (bookmark) =>
      runStorageOperation("put-bookmark", async () => {
        const validated = validateBookmark(bookmark);
        if (!validated.ok) {
          return validated;
        }
        const record = copyBookmark(validated.value);
        // Reading the document and writing the bookmark in one transaction means a concurrent
        // document removal cannot leave this bookmark dangling.
        return database.dexie.transaction("rw", database.documents, database.bookmarks, async () => {
          const stored = await database.documents.get(record.documentId);
          const document = stored === undefined ? undefined : validateDocument(stored);
          if (document !== undefined && !document.ok) {
            return document;
          }
          const resolved = resolveBookmark(document?.value, record);
          if (!resolved.ok) {
            return resolved;
          }
          await database.bookmarks.put(record);
          return { ok: true, value: record };
        });
      }),
    listByDocument: (documentId) =>
      runStorageOperation("list-bookmarks", async () =>
        readBookmarks(await database.bookmarks.where("documentId").equals(documentId).toArray()),
      ),
    listByBlock: (documentId, blockId) =>
      runStorageOperation("list-bookmarks", async () =>
        readBookmarks(await database.bookmarks.where("[documentId+blockId]").equals([documentId, blockId]).toArray()),
      ),
    remove: (bookmarkId) =>
      runStorageOperation("remove-bookmark", async () => {
        await database.bookmarks.delete(bookmarkId);
        return { ok: true, value: undefined };
      }),
  };
}

/**
 * Deletes stored bookmarks of `document.id` whose block is not in `document`, so a document
 * update or import never leaves an unresolvable bookmark. Must run inside a transaction that
 * includes the bookmarks table. Returns the removed IDs so the caller can report the loss.
 */
export async function removeUnresolvableBookmarks(
  database: ApplicationDatabase,
  document: AccessibleDocument,
): Promise<readonly string[]> {
  const blockIds = new Set(document.blocks.map((block) => block.id));
  const existing = await database.bookmarks.where("documentId").equals(document.id).toArray();
  const removed = existing.filter((record) => !blockIds.has(record.blockId)).map((record) => record.id);
  if (removed.length > 0) {
    await database.bookmarks.bulkDelete([...removed]);
  }
  return removed;
}

/** Validates stored records (IndexedDB is an input boundary, SF-2) and orders them deterministically. */
function readBookmarks(records: readonly unknown[]): RepositoryResult<readonly Bookmark[]> {
  const bookmarks: Bookmark[] = [];
  for (const [index, record] of records.entries()) {
    const validated = validateBookmark(record);
    if (!validated.ok) {
      return { ok: false, error: { ...validated.error, path: [index, ...validated.error.path] } };
    }
    bookmarks.push(validated.value);
  }
  bookmarks.sort(compareBookmarks);
  return { ok: true, value: bookmarks };
}

function compareBookmarks(left: Bookmark, right: Bookmark): number {
  if (left.createdAt !== right.createdAt) {
    return left.createdAt < right.createdAt ? -1 : 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
