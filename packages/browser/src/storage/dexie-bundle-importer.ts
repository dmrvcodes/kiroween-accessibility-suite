import { validateTransferBundle, type AccessibleDocument, type ResumeTarget, type TransferBundleV1 } from "@accessibility/core";
import type { ApplicationDatabase, LastImportRecord } from "./database";
import { removeUnresolvableBookmarks } from "./dexie-bookmark-repository";
import { toPreferencesRecord } from "./dexie-preference-repository";
import { runStorageOperation, type RepositoryResult } from "./storage.errors";

export interface ImportSummary {
  readonly document: AccessibleDocument;
  readonly bookmarkCount: number;
  readonly preferencesImported: boolean;
  /** Local bookmarks deleted because the imported version no longer contains their block. */
  readonly removedBookmarkIds: readonly string[];
  readonly resumeTarget?: ResumeTarget;
}

export interface BundleImporter {
  /**
   * Validates the complete bundle (schema, block IDs, ranges, references), then writes its
   * document, bookmarks and optional preferences in one transaction (SF-6). Any failure leaves
   * every table exactly as it was before the call (SF-3).
   */
  importBundle(bundle: TransferBundleV1): Promise<RepositoryResult<ImportSummary>>;
}

export function createDexieBundleImporter(database: ApplicationDatabase): BundleImporter {
  return {
    importBundle: (bundle) =>
      runStorageOperation("import-bundle", async () => {
        // Validate again even though the type says "validated": the value may have been built
        // or changed at runtime, and nothing may be written before the whole payload is valid.
        const validated = validateTransferBundle(bundle);
        if (!validated.ok) {
          return validated;
        }
        const { document, bookmarks, preferences, resumeTarget, sourceApp, exportedAt } = validated.value;
        const tables = [database.documents, database.bookmarks, database.preferences, database.metadata];
        return database.dexie.transaction("rw", tables, async () => {
          // A bookmark ID that already belongs to another document's bookmark would be silently
          // moved by a put. Check before the first write so a conflict changes nothing.
          const existing = await database.bookmarks.bulkGet(bookmarks.map((bookmark) => bookmark.id));
          const conflict = existing.findIndex((record) => record !== undefined && record.documentId !== document.id);
          if (conflict !== -1) {
            return {
              ok: false,
              error: {
                kind: "ValidationError",
                code: "validation_error",
                message: "A bookmark ID is already used by a bookmark of another document",
                path: ["bookmarks", conflict, "id"],
              },
            };
          }
          await database.documents.put(document);
          const removedBookmarkIds = await removeUnresolvableBookmarks(database, document);
          await database.bookmarks.bulkPut([...bookmarks]);
          if (preferences !== undefined) {
            await database.preferences.put(toPreferencesRecord(preferences));
          }
          const bookkeeping: LastImportRecord = { key: "last-import", documentId: document.id, sourceApp, exportedAt };
          await database.metadata.put(bookkeeping);
          return {
            ok: true,
            value: {
              document,
              bookmarkCount: bookmarks.length,
              preferencesImported: preferences !== undefined,
              removedBookmarkIds,
              ...(resumeTarget === undefined ? {} : { resumeTarget }),
            },
          };
        });
      }),
  };
}
