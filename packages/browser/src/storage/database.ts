import { APP_IDS, type AccessibilityPreferences, type AccessibleDocument, type AppId, type Bookmark } from "@accessibility/core";
import { Dexie, type Table } from "dexie";

/** IndexedDB name of one application's database: `kiroween-<app ID>`. */
export type ApplicationDatabaseName<Id extends AppId = AppId> = `kiroween-${Id}`;

export function applicationDatabaseName<Id extends AppId>(appId: Id): ApplicationDatabaseName<Id> {
  return `kiroween-${appId}`;
}

/**
 * IndexedDB database name for each application, derived from the core registry `APP_IDS`.
 * Applications never share a database (SF-8); documents move between them only through an
 * explicit export/import.
 */
export const applicationDatabaseNames: { readonly [Id in AppId]: ApplicationDatabaseName<Id> } = Object.freeze(
  // Object.fromEntries cannot express the per-key literal type; every APP_IDS entry is mapped.
  Object.fromEntries(APP_IDS.map((id) => [id, applicationDatabaseName(id)])) as { readonly [Id in AppId]: ApplicationDatabaseName<Id> },
);

/** Stored document: an allowlisted copy of a valid `AccessibleDocument`, validated again on read. */
export type DocumentRecord = AccessibleDocument;

/** Stored bookmark: an allowlisted copy of a valid `Bookmark`, validated again on read. */
export type BookmarkRecord = Bookmark;

export const DEFAULT_PROFILE_ID = "default";

export interface PreferencesRecord {
  readonly profileId: typeof DEFAULT_PROFILE_ID;
  readonly preferences: AccessibilityPreferences;
}

/** Import bookkeeping. Holds identifiers and timestamps only, never document content. */
export interface LastImportRecord {
  readonly key: "last-import";
  readonly documentId: string;
  readonly sourceApp: AppId;
  readonly exportedAt: string;
}

/**
 * Resume target of the last imported bundle for one document (SF-10), so the "continue from"
 * action survives a reload. IDs only. Written and cleared by the importer; removed with the document.
 */
export interface ResumeTargetRecord {
  readonly key: `resume-target:${string}`;
  readonly documentId: string;
  readonly blockId: string;
}

export function resumeTargetKey(documentId: string): ResumeTargetRecord["key"] {
  return `resume-target:${documentId}`;
}

export type MetadataRecord = LastImportRecord | ResumeTargetRecord;

/** One application's Dexie database with the shared version-1 schema. */
export interface ApplicationDatabase {
  readonly name: ApplicationDatabaseName;
  readonly dexie: Dexie;
  readonly documents: Table<DocumentRecord, string>;
  readonly bookmarks: Table<BookmarkRecord, string>;
  readonly preferences: Table<PreferencesRecord, string>;
  readonly metadata: Table<MetadataRecord, string>;
  close(): void;
  /** Deletes the whole database. Intended for tests and an explicit "erase local data" action. */
  delete(): Promise<void>;
}

const knownNames: readonly string[] = APP_IDS.map((id) => applicationDatabaseNames[id]);
const knownNameSet: ReadonlySet<string> = new Set(knownNames);
const UNKNOWN_NAME_MESSAGE = `An application-specific database name is required (${knownNames.join(" or ")})`;

/**
 * Creates the database handle for one application. The name is required and must be one of
 * `applicationDatabaseNames`; a missing, empty or unknown name is a programming error and throws
 * a `TypeError`, so two applications can never be wired to the same database by accident.
 * The database opens lazily on first use; open failures surface as repository errors.
 */
export function createApplicationDatabase(name: ApplicationDatabaseName): ApplicationDatabase {
  if (typeof name !== "string" || !knownNameSet.has(name)) {
    throw new TypeError(UNKNOWN_NAME_MESSAGE);
  }
  const dexie = new Dexie(name);
  dexie.version(1).stores({
    documents: "id, updatedAt, title",
    bookmarks: "id, documentId, [documentId+blockId]",
    preferences: "profileId",
    metadata: "key",
  });
  return {
    name,
    dexie,
    documents: dexie.table<DocumentRecord, string>("documents"),
    bookmarks: dexie.table<BookmarkRecord, string>("bookmarks"),
    preferences: dexie.table<PreferencesRecord, string>("preferences"),
    metadata: dexie.table<MetadataRecord, string>("metadata"),
    close: () => dexie.close(),
    delete: () => dexie.delete(),
  };
}
