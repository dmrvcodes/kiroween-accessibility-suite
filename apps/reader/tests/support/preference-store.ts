// Real Reader preference store and library over fake-indexeddb and jsdom localStorage (no mocks).
import "fake-indexeddb/auto";
import { applicationDatabaseNames, createApplicationStorage, type ApplicationStorage } from "@accessibility/browser";
import { createReaderPreferenceStore, type ReaderPreferenceStore } from "../../src/reader/reader-preferences";
import { createReaderLibrary, type ReaderLibrary } from "../../src/storage/reader-library";

const opened: ApplicationStorage[] = [];

/** A fresh connection to Reader's database, as a new Reader page would create it. */
export function testStorage(): ApplicationStorage {
  const storage = createApplicationStorage(applicationDatabaseNames.reader);
  opened.push(storage);
  return storage;
}

/** A fresh store on Reader's database, as a new Reader page would create it. */
export function testPreferenceStore(storage: ApplicationStorage = testStorage()): ReaderPreferenceStore {
  return createReaderPreferenceStore({ preferences: storage.preferences, layout: window.localStorage });
}

let clockTicks = 0;
let bookmarkIds = 0;

/** A Reader library on a fresh connection, with a clock that moves forward one second per call. */
export function testLibrary(storage: ApplicationStorage = testStorage()): ReaderLibrary {
  return createReaderLibrary({
    storage,
    clock: { now: () => new Date(Date.UTC(2026, 10, 24, 9, 0, clockTicks++)) },
    ids: { next: () => `bookmark-${++bookmarkIds}` },
  });
}

/** Closes every store, then deletes Reader's database and clears localStorage. */
export async function resetReaderStorage(): Promise<void> {
  for (const storage of opened.splice(0)) storage.database.close();
  await createApplicationStorage(applicationDatabaseNames.reader).database.delete();
  window.localStorage.clear();
  clockTicks = 0;
}
