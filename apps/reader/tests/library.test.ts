// @vitest-environment jsdom
// Reader library and preference persistence over real fake-indexeddb connections (R-6, R-7).
import { defaultPreferences, type AccessibleDocument } from "@accessibility/core";
import { afterEach, describe, expect, it } from "vitest";
import { libraryFailureText } from "../src/storage/reader-library";
import { resetReaderStorage, testLibrary, testPreferenceStore, testStorage } from "./support/preference-store";

afterEach(async () => {
  await resetReaderStorage();
});

const SOURCE = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;

function makeDocument(id: string, title: string): AccessibleDocument {
  return {
    schemaVersion: 1,
    id,
    title,
    createdAt: "2026-11-24T08:00:00.000Z",
    updatedAt: "2026-11-24T08:00:00.000Z",
    blocks: [
      { id: `${id}:1`, kind: "heading", level: 1, text: title, source: SOURCE },
      { id: `${id}:2`, kind: "paragraph", text: "Captions turn speech into text.", source: SOURCE },
    ],
  };
}

describe("Reader library (R-7)", () => {
  it("saves, lists most recent first, reopens after a restart and deletes documents", async () => {
    const library = testLibrary();
    const first = await library.saveDocument(makeDocument("doc-a", "First lesson"));
    const second = await library.saveDocument(makeDocument("doc-b", "Second lesson"));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok) return;
    // The save time becomes updatedAt; ID, createdAt and blocks are unchanged.
    expect(first.value.updatedAt > first.value.createdAt).toBe(true);
    expect(first.value.blocks.map((block) => block.id)).toEqual(["doc-a:1", "doc-a:2"]);

    // A new connection, as after an extension or browser restart.
    const restarted = testLibrary();
    const listed = await restarted.listDocuments();
    expect(listed).toEqual({
      ok: true,
      value: [
        { id: "doc-b", title: "Second lesson", sourceHost: "lesson.example", savedAt: expect.any(String), blockCount: 2 },
        { id: "doc-a", title: "First lesson", sourceHost: "lesson.example", savedAt: first.value.updatedAt, blockCount: 2 },
      ],
    });
    expect(await restarted.getDocument("doc-a")).toEqual({ ok: true, value: first.value });
    expect(await restarted.getDocument("missing")).toEqual({ ok: true, value: undefined });

    expect(await restarted.deleteDocument("doc-a")).toEqual({ ok: true, value: undefined });
    const after = await restarted.listDocuments();
    expect(after.ok && after.value.map((summary) => summary.id)).toEqual(["doc-b"]);
  });

  it("creates bookmarks on saved blocks, keeps them across restarts and removes them with their document", async () => {
    const library = testLibrary();
    const document = makeDocument("doc-a", "First lesson");
    await library.saveDocument(document);
    const labelled = await library.addBookmark(document, "doc-a:2", "  Key idea  ");
    const plain = await library.addBookmark(document, "doc-a:1", "   ");
    expect(labelled.ok && labelled.value).toMatchObject({ documentId: "doc-a", blockId: "doc-a:2", label: "Key idea" });
    expect(plain.ok && "label" in plain.value).toBe(false);

    const restarted = testLibrary();
    const listed = await restarted.listBookmarks("doc-a");
    expect(listed.ok && listed.value.map((bookmark) => bookmark.blockId)).toEqual(["doc-a:2", "doc-a:1"]);
    if (labelled.ok) expect(await restarted.deleteBookmark(labelled.value.id)).toEqual({ ok: true, value: undefined });
    await restarted.deleteDocument("doc-a");
    expect(await restarted.listBookmarks("doc-a")).toEqual({ ok: true, value: [] });
  });

  it("rejects a bookmark on an unsaved document, an unknown block or an over-long label with typed failures", async () => {
    const library = testLibrary();
    const document = makeDocument("doc-a", "First lesson");
    const unsaved = await library.addBookmark(document, "doc-a:2", "");
    expect(unsaved.ok ? null : unsaved.failure).toMatchObject({ operation: "add-bookmark", error: { kind: "ReferenceIntegrityError", path: ["documentId"] } });
    await library.saveDocument(document);
    const unknown = await library.addBookmark(document, "doc-a:9", "");
    expect(unknown.ok ? null : unknown.failure.error).toMatchObject({ kind: "ReferenceIntegrityError", path: ["blockId"] });
    const long = await library.addBookmark(document, "doc-a:2", "x".repeat(201));
    expect(long.ok ? null : long.failure.error).toMatchObject({ kind: "ValidationError", path: ["label"] });
  });

  it("reports a full browser storage as a StorageQuotaError and keeps previously saved documents", async () => {
    const storage = testStorage();
    const library = testLibrary(storage);
    await library.saveDocument(makeDocument("doc-a", "First lesson"));
    storage.database.documents.hook("creating", () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    const failed = await library.saveDocument(makeDocument("doc-b", "Second lesson"));
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.failure).toMatchObject({ operation: "save-document", error: { kind: "StorageQuotaError" } });
    expect(libraryFailureText(failed.failure)).toMatch(/browser storage is full\. The document is still open here\. Delete saved documents/);
    const listed = await testLibrary().listDocuments();
    expect(listed.ok && listed.value.map((summary) => summary.id)).toEqual(["doc-a"]);
  });
});

describe("Reader preferences after a restart (R-6)", () => {
  it("restores the shared profile, line length and speech settings through a fresh database connection", async () => {
    const storage = testStorage();
    const store = testPreferenceStore(storage);
    const visual = { ...defaultPreferences, fontScale: 2, lineHeight: 2, theme: "high-contrast" as const, reduceMotion: true };
    const speech = { rate: 1.5, voice: { voiceURI: "local-en-gb", name: "Local British", lang: "en-GB", localService: true } };
    expect(await store.saveVisual(visual)).toEqual({ ok: true });
    expect(await store.saveContentWidth(50)).toEqual({ ok: true });
    expect(await store.saveSpeech(speech)).toEqual({ ok: true });
    storage.database.close();

    const loaded = await testPreferenceStore().load();
    expect(loaded).toEqual({ preferences: { visual, contentWidth: 50, speech }, issues: [] });
  });
});
