import { validateTransferBundle, type AccessibleDocument, type ResumeTarget, type TransferBundleV1 } from "@accessibility/core";
import { resumeTargetKey, type ApplicationDatabase, type LastImportRecord, type ResumeTargetRecord } from "./database";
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

export interface ImportOptions {
  /**
   * Whether the bundle's optional preferences replace the default profile. Defaults to `true`.
   * Reader passes `false`, so a profile exported by Captions never overwrites the Reader user's
   * own settings.
   */
  readonly applyPreferences?: boolean;
}

export interface BundleImporter {
  /**
   * Validates the complete bundle (schema, block IDs, ranges, references), then writes its
   * document, bookmarks, optional preferences and resume target in one transaction (SF-6). Any
   * failure leaves every table exactly as it was before the call (SF-3).
   */
  importBundle(bundle: TransferBundleV1, options?: ImportOptions): Promise<RepositoryResult<ImportSummary>>;
  /**
   * Resume target recorded by the last import of this document, or `undefined`. A stored target
   * whose block is no longer in the stored document is reported as `undefined`.
   */
  getResumeTarget(documentId: string): Promise<RepositoryResult<ResumeTarget | undefined>>;
}

export function createDexieBundleImporter(database: ApplicationDatabase): BundleImporter {
  return {
    importBundle: (bundle, options = {}) =>
      runStorageOperation("import-bundle", async () => {
        // Validate again even though the type says "validated": the value may have been built
        // or changed at runtime, and nothing may be written before the whole payload is valid.
        const validated = validateTransferBundle(bundle);
        if (!validated.ok) {
          return validated;
        }
        const { document, bookmarks, resumeTarget, sourceApp, exportedAt } = validated.value;
        const preferences = options.applyPreferences === false ? undefined : validated.value.preferences;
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
          // The latest import decides the resume target: a bundle without one clears an older one.
          if (resumeTarget === undefined) {
            await database.metadata.delete(resumeTargetKey(document.id));
          } else {
            const record: ResumeTargetRecord = { key: resumeTargetKey(document.id), documentId: document.id, blockId: resumeTarget.blockId };
            await database.metadata.put(record);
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
    getResumeTarget: (documentId) =>
      runStorageOperation<ResumeTarget | undefined>("get-resume-target", async () =>
        database.dexie.transaction("r", database.documents, database.metadata, async () => {
          const record: unknown = await database.metadata.get(resumeTargetKey(documentId));
          if (record === undefined) {
            return { ok: true, value: undefined };
          }
          if (!isResumeTargetRecord(record, documentId)) {
            // A damaged record is reported, not skipped, like every other stored record.
            return { ok: false, error: { kind: "ValidationError", code: "validation_error", message: "The stored resume target is damaged", path: ["resumeTarget"] } };
          }
          const stored = await database.documents.get(documentId);
          const resolves = stored?.blocks.some((block) => block.id === record.blockId) === true;
          return { ok: true, value: resolves ? { blockId: record.blockId } : undefined };
        }),
      ),
  };
}

function isResumeTargetRecord(record: unknown, documentId: string): record is ResumeTargetRecord {
  if (typeof record !== "object" || record === null) return false;
  const candidate = record as Partial<Record<keyof ResumeTargetRecord, unknown>>;
  return candidate.documentId === documentId && typeof candidate.blockId === "string" && candidate.blockId.trim() !== "";
}
