import { createApplicationDatabase, type ApplicationDatabase, type ApplicationDatabaseName } from "./database";
import { createDexieBookmarkRepository, type BookmarkRepository } from "./dexie-bookmark-repository";
import { createDexieBundleImporter, type BundleImporter } from "./dexie-bundle-importer";
import { createDexieDocumentRepository, type DocumentRepository } from "./dexie-document-repository";
import { createDexiePreferenceRepository, type PreferenceRepository } from "./dexie-preference-repository";

/** All repositories of one application, backed by that application's own database. */
export interface ApplicationStorage extends BundleImporter {
  readonly database: ApplicationDatabase;
  readonly documents: DocumentRepository;
  readonly bookmarks: BookmarkRepository;
  readonly preferences: PreferenceRepository;
}

/** Composition root for Reader (`kiroween-reader`) or Captions (`kiroween-captions`) persistence. */
export function createApplicationStorage(name: ApplicationDatabaseName): ApplicationStorage {
  const database = createApplicationDatabase(name);
  const importer = createDexieBundleImporter(database);
  return {
    database,
    documents: createDexieDocumentRepository(database),
    bookmarks: createDexieBookmarkRepository(database),
    preferences: createDexiePreferenceRepository(database),
    importBundle: importer.importBundle,
    getResumeTarget: importer.getResumeTarget,
  };
}
