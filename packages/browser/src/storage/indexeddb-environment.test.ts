import { describe, expect, it } from "vitest";

// Smoke test for the package test environment (shared-foundation Task 1, groundwork for SF-8).
// It proves IndexedDB is available and that databases are isolated by name, which is the
// property the per-application database factory in Task 6 relies on.

const STORE = "records";

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(STORE, { keyPath: "id" });
  };
  return requestToPromise(request);
}

async function putRecord(db: IDBDatabase, record: { id: string; value: string }): Promise<void> {
  const transaction = db.transaction(STORE, "readwrite");
  transaction.objectStore(STORE).put(record);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  });
}

function getRecord(db: IDBDatabase, id: string): Promise<unknown> {
  return requestToPromise(db.transaction(STORE, "readonly").objectStore(STORE).get(id));
}

describe("IndexedDB test environment", () => {
  it("provides a global IndexedDB implementation", () => {
    expect(typeof indexedDB.open).toBe("function");
  });

  it("isolates records between differently named databases", async () => {
    const reader = await openDatabase("env-smoke-reader");
    const captions = await openDatabase("env-smoke-captions");
    try {
      await putRecord(reader, { id: "doc-1", value: "reader-only" });

      expect(await getRecord(reader, "doc-1")).toEqual({ id: "doc-1", value: "reader-only" });
      expect(await getRecord(captions, "doc-1")).toBeUndefined();
    } finally {
      reader.close();
      captions.close();
    }
  });
});
