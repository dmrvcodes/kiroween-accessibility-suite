// Real Reader preference store over fake-indexeddb and jsdom localStorage (no mocks).
import "fake-indexeddb/auto";
import { applicationDatabaseNames, createApplicationStorage, type ApplicationStorage } from "@accessibility/browser";
import { createReaderPreferenceStore, type ReaderPreferenceStore } from "../../src/reader/reader-preferences";

const opened: ApplicationStorage[] = [];

/** A fresh store on Reader's database, as a new Reader page would create it. */
export function testPreferenceStore(): ReaderPreferenceStore {
  const storage = createApplicationStorage(applicationDatabaseNames.reader);
  opened.push(storage);
  return createReaderPreferenceStore({ preferences: storage.preferences, layout: window.localStorage });
}

/** Closes every store, then deletes Reader's database and clears localStorage. */
export async function resetReaderStorage(): Promise<void> {
  for (const storage of opened.splice(0)) storage.database.close();
  await createApplicationStorage(applicationDatabaseNames.reader).database.delete();
  window.localStorage.clear();
}
