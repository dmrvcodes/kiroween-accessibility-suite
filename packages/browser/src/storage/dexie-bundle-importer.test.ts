import type { AccessibilityPreferences, AccessibleDocument, Bookmark, BlockKind, TransferBundleV1 } from "@accessibility/core";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { createApplicationStorage, type ApplicationStorage } from "./application-storage";
import { applicationDatabaseNames, type ApplicationDatabaseName } from "./database";
import { T2, bookmarkFixture, bundleFixture, documentFixture, largeTextPreferences, readableState, unwrap } from "./test-support";

const opened: ApplicationStorage[] = [];
function open(name: ApplicationDatabaseName = applicationDatabaseNames.reader): ApplicationStorage {
  const storage = createApplicationStorage(name);
  opened.push(storage);
  return storage;
}
async function closeAndDeleteAll(): Promise<void> {
  for (const storage of opened.splice(0)) {
    await storage.database.delete();
  }
}
afterEach(closeAndDeleteAll);

/** Commits a document, one bookmark and a profile so failed imports have prior state to preserve. */
async function seedCommittedState(storage: ApplicationStorage): Promise<void> {
  unwrap(await storage.documents.put(documentFixture()));
  unwrap(await storage.bookmarks.put(bookmarkFixture({ id: "local-bookmark", blockId: "block-1" })));
  unwrap(await storage.preferences.save(largeTextPreferences));
}

const revisedBundle = bundleFixture({
  document: documentFixture({
    title: "Imported transcript",
    updatedAt: T2,
    blocks: [documentFixture().blocks[1]!, { ...documentFixture().blocks[1]!, id: "block-3", text: "Plants release oxygen." }],
  }),
  bookmarks: [bookmarkFixture({ id: "imported-1" }), bookmarkFixture({ id: "imported-2", blockId: "block-3", label: "Oxygen" })],
  preferences: { fontScale: 1.5, lineHeight: 1.8, theme: "dark", reduceMotion: false },
  resumeTarget: { blockId: "block-3" },
});

describe("bundle import (SF-3, SF-6)", () => {
  it("commits the document, bookmarks, preferences and bookkeeping together", async () => {
    const storage = open();
    await seedCommittedState(storage);
    const summary = unwrap(await storage.importBundle(revisedBundle));
    expect(summary).toEqual({
      document: revisedBundle.document,
      bookmarkCount: 2,
      preferencesImported: true,
      // The local bookmark pointed at block-1, which the imported version no longer has.
      removedBookmarkIds: ["local-bookmark"],
      resumeTarget: { blockId: "block-3" },
    });
    expect(await readableState(storage)).toEqual({
      documents: [revisedBundle.document],
      bookmarks: [revisedBundle.bookmarks],
      preferences: revisedBundle.preferences,
      metadata: [
        { key: "last-import", documentId: "document-1", sourceApp: "captions", exportedAt: T2 },
        { key: "resume-target:document-1", documentId: "document-1", blockId: "block-3" },
      ],
    });
  });

  it("keeps the saved profile when preferences are not applied, and still commits the rest", async () => {
    const storage = open();
    await seedCommittedState(storage);
    const summary = unwrap(await storage.importBundle(revisedBundle, { applyPreferences: false }));
    expect(summary.preferencesImported).toBe(false);
    const state = await readableState(storage);
    expect(state.preferences).toEqual(largeTextPreferences);
    expect(state.documents).toEqual([revisedBundle.document]);
  });

  it("records the resume target for reloads, clears it on a later import without one and on remove", async () => {
    const storage = open();
    unwrap(await storage.importBundle(revisedBundle));
    expect(unwrap(await storage.getResumeTarget("document-1"))).toEqual({ blockId: "block-3" });
    expect(unwrap(await storage.getResumeTarget("other-document"))).toBeUndefined();
    // A later saved version without the block no longer offers it.
    unwrap(await storage.documents.put(documentFixture()));
    expect(unwrap(await storage.getResumeTarget("document-1"))).toBeUndefined();

    unwrap(await storage.importBundle(revisedBundle));
    const { resumeTarget: _dropped, ...withoutTarget } = revisedBundle;
    unwrap(await storage.importBundle(withoutTarget));
    expect(unwrap(await storage.getResumeTarget("document-1"))).toBeUndefined();

    unwrap(await storage.importBundle(revisedBundle));
    unwrap(await storage.documents.remove("document-1"));
    expect(await storage.database.metadata.toArray()).toEqual([{ key: "last-import", documentId: "document-1", sourceApp: "captions", exportedAt: T2 }]);
  });

  it("reports a damaged stored resume target", async () => {
    const storage = open();
    unwrap(await storage.importBundle(revisedBundle));
    await storage.database.metadata.put({ key: "resume-target:document-1", documentId: "document-1", blockId: 7 } as never);
    expect(await storage.getResumeTarget("document-1")).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["resumeTarget"] } });
  });

  it("rolls back every table when a write fails mid-transaction", async () => {
    const storage = open();
    await seedCommittedState(storage);
    const before = await readableState(storage);
    // Fails the bookmark write, after the document write has already happened in the transaction.
    let documentWritten = false;
    storage.database.documents.hook("updating", () => {
      documentWritten = true;
    });
    storage.database.bookmarks.hook("creating", () => {
      throw new Error("simulated bookmark write failure");
    });

    const result = await storage.importBundle(revisedBundle);

    expect(result).toMatchObject({ ok: false, error: { kind: "PersistenceError", code: "persistence_error", operation: "import-bundle" } });
    expect(documentWritten).toBe(true);
    expect(await readableState(storage)).toEqual(before);
  });

  it("maps a quota failure during import to StorageQuotaError and keeps prior data", async () => {
    const storage = open();
    await seedCommittedState(storage);
    const before = await readableState(storage);
    storage.database.metadata.hook("creating", () => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    expect(await storage.importBundle(revisedBundle)).toMatchObject({ ok: false, error: { kind: "StorageQuotaError" } });
    expect(await readableState(storage)).toEqual(before);
  });

  it("rejects an invalid or unsupported payload before any write", async () => {
    const storage = open();
    await seedCommittedState(storage);
    const before = await readableState(storage);
    const danglingBookmark = { ...revisedBundle, bookmarks: [bookmarkFixture({ id: "imported-1", blockId: "missing" })] };
    expect(await storage.importBundle(danglingBookmark)).toMatchObject({
      ok: false,
      error: { kind: "ReferenceIntegrityError", path: ["bookmarks", 0, "blockId"] },
    });
    const future = { ...revisedBundle, schemaVersion: 2 } as unknown as TransferBundleV1;
    expect(await storage.importBundle(future)).toMatchObject({ ok: false, error: { kind: "UnsupportedSchemaError", schemaVersion: 2 } });
    const outOfRange = { ...revisedBundle, preferences: { ...largeTextPreferences, fontScale: 10 } };
    expect(await storage.importBundle(outOfRange)).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["preferences", "fontScale"] } });
    expect(await readableState(storage)).toEqual(before);
  });

  it("rejects a bookmark ID that belongs to another document without writing", async () => {
    const storage = open();
    unwrap(await storage.documents.put(documentFixture({ id: "other-document" })));
    unwrap(await storage.bookmarks.put(bookmarkFixture({ id: "imported-2", documentId: "other-document" })));
    const before = await readableState(storage);
    expect(await storage.importBundle(revisedBundle)).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", path: ["bookmarks", 1, "id"] },
    });
    expect(await readableState(storage)).toEqual(before);
  });
});

const kinds: readonly BlockKind[] = ["heading", "paragraph", "list-item", "quote", "caption"];
const textArbitrary = fc.stringMatching(/^[A-Za-z]{1,10}( [A-Za-z]{1,10}){0,3}$/);
const timestampArbitrary = fc
  .integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2027, 0, 1) })
  .map((milliseconds) => new Date(milliseconds).toISOString());

const documentArbitrary: fc.Arbitrary<AccessibleDocument> = fc
  .record({
    id: fc.stringMatching(/^doc-[a-z0-9]{1,8}$/),
    title: textArbitrary,
    createdAt: timestampArbitrary,
    updatedAt: timestampArbitrary,
    blocks: fc.uniqueArray(
      fc.record({
        id: fc.stringMatching(/^block-[a-z0-9]{1,8}$/),
        kind: fc.constantFrom(...kinds),
        text: textArbitrary,
        range: fc.option(fc.tuple(fc.nat(3600), fc.nat(60)), { nil: undefined }),
      }),
      { minLength: 1, maxLength: 6, selector: (block) => block.id },
    ),
  })
  .map(({ blocks, ...document }) => ({
    schemaVersion: 1 as const,
    ...document,
    blocks: blocks.map(({ range, ...block }) => ({
      ...block,
      source:
        range === undefined
          ? { sourceUrl: "https://example.test/lesson", sourceType: "web-page" as const }
          : { sourceUrl: "https://example.test/video", sourceType: "media" as const, startSeconds: range[0], endSeconds: range[0] + range[1] },
    })),
  }));

const preferencesArbitrary: fc.Arbitrary<AccessibilityPreferences> = fc.record({
  fontScale: fc.double({ min: 0.8, max: 3, noNaN: true }),
  lineHeight: fc.double({ min: 1, max: 3, noNaN: true }),
  theme: fc.constantFrom("light", "dark", "high-contrast"),
  reduceMotion: fc.boolean(),
});

const bundleArbitrary: fc.Arbitrary<TransferBundleV1> = documentArbitrary.chain((document) =>
  fc.record({
    format: fc.constant("kiroween-accessibility-bundle" as const),
    schemaVersion: fc.constant(1 as const),
    exportedAt: timestampArbitrary,
    sourceApp: fc.constantFrom("reader" as const, "captions" as const),
    document: fc.constant(document),
    bookmarks: fc.uniqueArray(
      fc.record({
        id: fc.stringMatching(/^bm-[a-z0-9]{1,8}$/),
        documentId: fc.constant(document.id),
        blockId: fc.constantFrom(...document.blocks.map((block) => block.id)),
        createdAt: timestampArbitrary,
      }),
      { maxLength: 4, selector: (bookmark: Bookmark) => bookmark.id },
    ),
    preferences: preferencesArbitrary,
  }),
);

describe("idempotent persistence (acceptance property)", () => {
  it("applying the same accepted value twice yields the same readable state as applying it once", async () => {
    /** **Validates: Requirements SF-3, SF-6, SF-7** */
    await fc.assert(
      fc.asyncProperty(bundleArbitrary, fc.constantFrom(...Object.values(applicationDatabaseNames)), async (bundle, name) => {
        try {
          const once = open(name);
          unwrap(await once.importBundle(bundle));
          const afterOnce = await readableState(once);
          unwrap(await once.importBundle(bundle));
          unwrap(await once.documents.put(bundle.document));
          for (const bookmark of bundle.bookmarks) {
            unwrap(await once.bookmarks.put(bookmark));
          }
          unwrap(await once.preferences.save(bundle.preferences ?? largeTextPreferences));
          expect(await readableState(once)).toEqual(afterOnce);
          expect(afterOnce.documents).toEqual([bundle.document]);
          expect(afterOnce.bookmarks[0]).toHaveLength(bundle.bookmarks.length);
        } finally {
          await closeAndDeleteAll();
        }
      }),
      { numRuns: 40 },
    );
  });
});
