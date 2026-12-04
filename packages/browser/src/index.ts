import type { DocumentRepository } from "./storage/dexie-document-repository";

export { createApplicationStorage } from "./storage/application-storage";
export type { ApplicationStorage } from "./storage/application-storage";
export { applicationDatabaseName, applicationDatabaseNames, createApplicationDatabase } from "./storage/database";
export type { ApplicationDatabase, ApplicationDatabaseName } from "./storage/database";
export { createDexieBookmarkRepository } from "./storage/dexie-bookmark-repository";
export type { BookmarkRepository } from "./storage/dexie-bookmark-repository";
export { createDexieBundleImporter } from "./storage/dexie-bundle-importer";
export type { BundleImporter, ImportOptions, ImportSummary } from "./storage/dexie-bundle-importer";
export { createDexieDocumentRepository } from "./storage/dexie-document-repository";
export type { DocumentRepository, PutDocumentResult } from "./storage/dexie-document-repository";
export { createDexiePreferenceRepository } from "./storage/dexie-preference-repository";
export type { PreferenceRepository } from "./storage/dexie-preference-repository";
export type {
  PersistenceError,
  RepositoryError,
  RepositoryResult,
  StorageError,
  StorageOperation,
  StorageQuotaError,
} from "./storage/storage.errors";

/**
 * Persistence port used by application code. Implemented by `createDexieDocumentRepository`;
 * it replaces the earlier promise-of-value `DocumentStoragePort` so storage failures are typed
 * results instead of rejected promises.
 */
export type DocumentStoragePort = DocumentRepository;

export interface SourceNavigator {
  canNavigate(sourceUrl: string): Promise<boolean>;
  navigate(sourceUrl: string, timeSeconds?: number): Promise<void>;
}
