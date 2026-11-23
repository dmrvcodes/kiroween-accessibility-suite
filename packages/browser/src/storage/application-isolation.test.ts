import { defaultPreferences } from "@accessibility/core";
import { afterEach, describe, expect, it } from "vitest";
import { createApplicationStorage, type ApplicationStorage } from "./application-storage";
import { applicationDatabaseNames } from "./database";
import { bookmarkFixture, bundleFixture, documentFixture, largeTextPreferences, readableState, unwrap } from "./test-support";

describe("Reader and Captions storage isolation (SF-8)", () => {
  let reader: ApplicationStorage;
  let captions: ApplicationStorage;
  afterEach(async () => {
    await reader.database.delete();
    await captions.database.delete();
  });

  it("uses a separate database per application", () => {
    reader = createApplicationStorage(applicationDatabaseNames.reader);
    captions = createApplicationStorage(applicationDatabaseNames.captions);
    expect(reader.database.dexie.name).toBe("kiroween-reader");
    expect(captions.database.dexie.name).toBe("kiroween-captions");
  });

  it("never exposes one application's documents, bookmarks, preferences or imports to the other", async () => {
    reader = createApplicationStorage(applicationDatabaseNames.reader);
    captions = createApplicationStorage(applicationDatabaseNames.captions);
    const emptyState = await readableState(captions);

    unwrap(await reader.documents.put(documentFixture()));
    unwrap(await reader.bookmarks.put(bookmarkFixture()));
    unwrap(await reader.preferences.save(largeTextPreferences));
    unwrap(await reader.importBundle(bundleFixture({ document: documentFixture({ id: "imported" }), bookmarks: [] })));

    expect(await readableState(captions)).toEqual(emptyState);
    expect(unwrap(await captions.documents.get("document-1"))).toBeUndefined();
    expect(unwrap(await captions.preferences.get())).toEqual(defaultPreferences);
    // A Captions bookmark cannot reference a document that exists only in Reader.
    expect(await captions.bookmarks.put(bookmarkFixture({ id: "cross-app" }))).toMatchObject({
      ok: false,
      error: { kind: "ReferenceIntegrityError", path: ["documentId"] },
    });

    // The same document ID holds independent values, and removal in one app leaves the other intact.
    unwrap(await captions.documents.put(documentFixture({ title: "Captions transcript" })));
    unwrap(await reader.documents.remove("document-1"));
    expect(unwrap(await captions.documents.get("document-1"))?.title).toBe("Captions transcript");
    expect(unwrap(await reader.documents.get("document-1"))).toBeUndefined();
    expect(unwrap(await reader.documents.get("imported"))?.id).toBe("imported");
  });
});
