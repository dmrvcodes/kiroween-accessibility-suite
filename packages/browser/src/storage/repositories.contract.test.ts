import { defaultPreferences } from "@accessibility/core";
import { afterEach, describe, expect, it } from "vitest";
import { createApplicationStorage, type ApplicationStorage } from "./application-storage";
import { applicationDatabaseNames, createApplicationDatabase, type ApplicationDatabaseName } from "./database";
import { T1, T2, bookmarkFixture, documentFixture, largeTextPreferences, unwrap } from "./test-support";

describe("application database factory (SF-8)", () => {
  it.each([undefined, "", "   ", "reader", "kiroween-shared"])("rejects a missing or non-application name: %j", (name) => {
    expect(() => createApplicationDatabase(name as unknown as ApplicationDatabaseName)).toThrow(TypeError);
  });
});

// Contract shared by both application factories: Reader and Captions must behave identically.
describe.each(Object.entries(applicationDatabaseNames))("%s repositories (SF-3, SF-7)", (_app, name) => {
  const opened: ApplicationStorage[] = [];
  function open(): ApplicationStorage {
    const storage = createApplicationStorage(name);
    opened.push(storage);
    return storage;
  }
  afterEach(async () => {
    for (const storage of opened.splice(0)) {
      storage.database.close();
    }
    await createApplicationDatabase(name).delete();
  });

  describe("documents", () => {
    it("restores the most recently committed document after the database is reopened", async () => {
      const first = open();
      unwrap(await first.documents.put(documentFixture()));
      unwrap(await first.documents.put(documentFixture({ title: "Revised transcript", updatedAt: T1 })));
      first.database.close();

      const reopened = open();
      expect(unwrap(await reopened.documents.get("document-1"))).toEqual(documentFixture({ title: "Revised transcript", updatedAt: T1 }));
      expect(unwrap(await reopened.documents.get("missing"))).toBeUndefined();
    });

    it("lists documents most recently updated first", async () => {
      const storage = open();
      unwrap(await storage.documents.put(documentFixture({ id: "old" })));
      unwrap(await storage.documents.put(documentFixture({ id: "newest", updatedAt: T2 })));
      unwrap(await storage.documents.put(documentFixture({ id: "middle", updatedAt: T1 })));
      expect(unwrap(await storage.documents.list()).map((document) => document.id)).toEqual(["newest", "middle", "old"]);
    });

    it("rejects an invalid document without writing, and stores only allowlisted fields", async () => {
      const storage = open();
      unwrap(await storage.documents.put(documentFixture()));
      const duplicateBlocks = documentFixture({ title: "Broken", blocks: [documentFixture().blocks[0]!, documentFixture().blocks[0]!] });
      expect(await storage.documents.put(duplicateBlocks)).toMatchObject({ ok: false, error: { kind: "ValidationError" } });
      const withUiState = Object.assign(documentFixture({ title: "UI copy" }), { scrollTop: 120 });
      expect(await storage.documents.put(withUiState)).toMatchObject({ ok: false, error: { kind: "ValidationError" } });
      expect(await storage.database.documents.get("document-1")).toEqual(documentFixture());
    });

    it("validates stored records on read", async () => {
      const storage = open();
      await storage.database.documents.put({ ...documentFixture(), title: "   " });
      expect(await storage.documents.get("document-1")).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["title"] } });
      expect(await storage.documents.list()).toMatchObject({ ok: false, error: { kind: "ValidationError", path: [0, "title"] } });
      await storage.database.documents.put({ ...documentFixture(), schemaVersion: 2 } as never);
      expect(await storage.documents.get("document-1")).toMatchObject({ ok: false, error: { kind: "UnsupportedSchemaError", schemaVersion: 2 } });
    });

    it("removes a document together with its bookmarks", async () => {
      const storage = open();
      unwrap(await storage.documents.put(documentFixture()));
      unwrap(await storage.documents.put(documentFixture({ id: "document-2" })));
      unwrap(await storage.bookmarks.put(bookmarkFixture()));
      unwrap(await storage.bookmarks.put(bookmarkFixture({ id: "bookmark-2", documentId: "document-2" })));
      unwrap(await storage.documents.remove("document-1"));
      expect(unwrap(await storage.documents.get("document-1"))).toBeUndefined();
      expect(await storage.database.bookmarks.toArray()).toEqual([bookmarkFixture({ id: "bookmark-2", documentId: "document-2" })]);
    });

    it("reports and removes bookmarks whose block an update deleted", async () => {
      const storage = open();
      unwrap(await storage.documents.put(documentFixture()));
      unwrap(await storage.bookmarks.put(bookmarkFixture({ id: "on-heading", blockId: "block-1" })));
      unwrap(await storage.bookmarks.put(bookmarkFixture({ id: "on-caption", blockId: "block-2" })));
      const withoutCaption = documentFixture({ updatedAt: T1, blocks: [documentFixture().blocks[0]!] });
      expect(unwrap(await storage.documents.put(withoutCaption)).removedBookmarkIds).toEqual(["on-caption"]);
      expect(unwrap(await storage.bookmarks.listByDocument("document-1")).map((bookmark) => bookmark.id)).toEqual(["on-heading"]);
    });

    it("maps a quota failure to StorageQuotaError without exposing the cause in JSON", async () => {
      const storage = open();
      storage.database.documents.hook("creating", () => {
        throw new DOMException("quota", "QuotaExceededError");
      });
      const result = await storage.documents.put(documentFixture());
      expect(result).toMatchObject({ ok: false, error: { kind: "StorageQuotaError", code: "storage_quota_exceeded", operation: "put-document" } });
      if (!result.ok) {
        expect(result.error).toHaveProperty("cause");
        expect(JSON.parse(JSON.stringify(result.error))).not.toHaveProperty("cause");
      }
    });
  });

  describe("bookmarks", () => {
    it("stores a bookmark only when its document and block exist", async () => {
      const storage = open();
      expect(await storage.bookmarks.put(bookmarkFixture())).toMatchObject({
        ok: false,
        error: { kind: "ReferenceIntegrityError", path: ["documentId"] },
      });
      unwrap(await storage.documents.put(documentFixture()));
      expect(await storage.bookmarks.put(bookmarkFixture({ blockId: "missing" }))).toMatchObject({
        ok: false,
        error: { kind: "ReferenceIntegrityError", path: ["blockId"] },
      });
      expect(await storage.bookmarks.put(bookmarkFixture({ label: "  padded  " }))).toMatchObject({
        ok: false,
        error: { kind: "ValidationError", path: ["label"] },
      });
      expect(await storage.database.bookmarks.count()).toBe(0);

      const labelled = bookmarkFixture({ label: "Key definition" });
      expect(unwrap(await storage.bookmarks.put(labelled))).toEqual(labelled);
      expect(unwrap(await storage.bookmarks.listByDocument("document-1"))).toEqual([labelled]);
    });

    it("lists by document and by block in creation order, and removes by ID", async () => {
      const storage = open();
      unwrap(await storage.documents.put(documentFixture()));
      const later = bookmarkFixture({ id: "a-later", createdAt: T2 });
      const earlier = bookmarkFixture({ id: "z-earlier", createdAt: T1 });
      const heading = bookmarkFixture({ id: "heading", blockId: "block-1" });
      for (const bookmark of [later, earlier, heading]) {
        unwrap(await storage.bookmarks.put(bookmark));
      }
      expect(unwrap(await storage.bookmarks.listByDocument("document-1")).map((bookmark) => bookmark.id)).toEqual(["heading", "z-earlier", "a-later"]);
      expect(unwrap(await storage.bookmarks.listByBlock("document-1", "block-2")).map((bookmark) => bookmark.id)).toEqual(["z-earlier", "a-later"]);
      unwrap(await storage.bookmarks.remove("z-earlier"));
      expect(unwrap(await storage.bookmarks.listByBlock("document-1", "block-2"))).toEqual([later]);
    });
  });

  describe("preferences", () => {
    it("returns core defaults when nothing is saved and restores a saved profile after reopening", async () => {
      const first = open();
      expect(unwrap(await first.preferences.get())).toEqual(defaultPreferences);
      unwrap(await first.preferences.save(largeTextPreferences));
      first.database.close();
      expect(unwrap(await open().preferences.get())).toEqual(largeTextPreferences);
    });

    it("keeps the prior profile when a save or update is invalid", async () => {
      const storage = open();
      unwrap(await storage.preferences.save(largeTextPreferences));
      expect(await storage.preferences.save({ ...largeTextPreferences, fontScale: 9 })).toMatchObject({
        ok: false,
        error: { kind: "ValidationError", path: ["fontScale"] },
      });
      expect(await storage.preferences.update({ lineHeight: Number.NaN })).toMatchObject({
        ok: false,
        error: { kind: "ValidationError", path: ["lineHeight"] },
      });
      expect(unwrap(await storage.preferences.get())).toEqual(largeTextPreferences);
      expect(unwrap(await storage.preferences.update({ theme: "dark" }))).toEqual({ ...largeTextPreferences, theme: "dark" });
      expect(unwrap(await storage.preferences.get())).toEqual({ ...largeTextPreferences, theme: "dark" });
    });

    it("validates the stored profile on read", async () => {
      const storage = open();
      await storage.database.preferences.put({ profileId: "default", preferences: { ...defaultPreferences, theme: "neon" } } as never);
      expect(await storage.preferences.get()).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["preferences", "theme"] } });
    });
  });
});
