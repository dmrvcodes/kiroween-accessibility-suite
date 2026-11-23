import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Node has no IndexedDB. `fake-indexeddb/auto` installs a spec-compliant in-memory
    // implementation on globalThis (indexedDB, IDBKeyRange, ...) before each test file runs,
    // so repository tests exercise the same API the extensions use in the browser.
    setupFiles: ["fake-indexeddb/auto"],
  },
});
