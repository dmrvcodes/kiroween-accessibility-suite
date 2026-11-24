import { copyDocument, validateDocument, type AccessibleDocument } from "@accessibility/core";
import { resumeTargetKey, type ApplicationDatabase } from "./database";
import { removeUnresolvableBookmarks } from "./dexie-bookmark-repository";
import { runStorageOperation, type RepositoryResult } from "./storage.errors";

export interface PutDocumentResult {
  readonly document: AccessibleDocument;
  /** Bookmarks deleted because the saved version no longer contains their block. */
  readonly removedBookmarkIds: readonly string[];
}

export interface DocumentRepository {
  /** Validates and stores the document, replacing any stored version with the same ID. */
  put(document: AccessibleDocument): Promise<RepositoryResult<PutDocumentResult>>;
  /** Returns `undefined` when no document has this ID. */
  get(documentId: string): Promise<RepositoryResult<AccessibleDocument | undefined>>;
  /** All documents, most recently updated first (ties ordered by ID, descending). */
  list(): Promise<RepositoryResult<readonly AccessibleDocument[]>>;
  /** Removes the document, its bookmarks and its imported resume target in one transaction. */
  remove(documentId: string): Promise<RepositoryResult<void>>;
}

export function createDexieDocumentRepository(database: ApplicationDatabase): DocumentRepository {
  return {
    put: (document) =>
      runStorageOperation("put-document", async () => {
        const validated = validateDocument(document);
        if (!validated.ok) {
          return validated;
        }
        const record = copyDocument(validated.value);
        return database.dexie.transaction("rw", database.documents, database.bookmarks, async () => {
          await database.documents.put(record);
          const removedBookmarkIds = await removeUnresolvableBookmarks(database, record);
          return { ok: true, value: { document: record, removedBookmarkIds } };
        });
      }),
    get: (documentId) =>
      runStorageOperation<AccessibleDocument | undefined>("get-document", async () => {
        const record = await database.documents.get(documentId);
        return record === undefined ? { ok: true, value: undefined } : validateDocument(record);
      }),
    list: () =>
      runStorageOperation("list-documents", async () => {
        const records = await database.documents.orderBy("updatedAt").reverse().toArray();
        const documents: AccessibleDocument[] = [];
        for (const [index, record] of records.entries()) {
          const validated = validateDocument(record);
          if (!validated.ok) {
            // A damaged record is reported rather than skipped, so loss stays visible.
            return validated.error.kind === "ValidationError"
              ? { ok: false, error: { ...validated.error, path: [index, ...validated.error.path] } }
              : validated;
          }
          documents.push(validated.value);
        }
        return { ok: true, value: documents };
      }),
    remove: (documentId) =>
      runStorageOperation("remove-document", async () => {
        await database.dexie.transaction("rw", [database.documents, database.bookmarks, database.metadata], async () => {
          await database.bookmarks.where("documentId").equals(documentId).delete();
          await database.metadata.delete(resumeTargetKey(documentId));
          await database.documents.delete(documentId);
        });
        return { ok: true, value: undefined };
      }),
  };
}
