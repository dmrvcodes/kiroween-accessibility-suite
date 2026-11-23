import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createDocument,
  updateDocument,
  type AccessibleDocument,
  type BlockDraft,
  type DocumentDependencies,
  type SourceReference,
} from "../documents/document";
import { createBookmark, resolveBookmark, validateBookmark, validateBookmarkReferences, type Bookmark } from "./bookmark";
import { BOOKMARK_LABEL_MAX_LENGTH } from "./bookmark.schema";

const timestamp = "2026-11-23T10:00:00.000Z";
const source: SourceReference = { sourceUrl: "https://example.test/article", sourceType: "web-page" };

function dependencies(prefix = "id", iso = timestamp): DocumentDependencies {
  let counter = 0;
  return { clock: { now: () => new Date(iso) }, ids: { next: () => `${prefix}-${++counter}` } };
}

const document: AccessibleDocument = {
  schemaVersion: 1,
  id: "document-1",
  title: "Article",
  createdAt: timestamp,
  updatedAt: timestamp,
  blocks: [
    { id: "block-1", kind: "heading", text: "Title", source },
    { id: "block-2", kind: "paragraph", text: "Body", source },
  ],
};

const bookmark: Bookmark = { id: "bookmark-1", documentId: "document-1", blockId: "block-2", createdAt: timestamp };

describe("bookmark validation (SF-2, SF-4)", () => {
  it("accepts a valid bookmark and returns an allowlisted copy", () => {
    const result = validateBookmark({ ...bookmark, label: "Key point" });
    expect(result).toEqual({ ok: true, value: { ...bookmark, label: "Key point" } });

    expect(validateBookmark({ ...bookmark, browserKey: 7 })).toMatchObject({ ok: false, error: { kind: "ValidationError" } });
  });

  it.each([
    ["blank id", { id: "  " }, ["id"]],
    ["blank block id", { blockId: "" }, ["blockId"]],
    ["non-UTC createdAt", { createdAt: "2026-11-23T10:00:00+02:00" }, ["createdAt"]],
    ["blank label", { label: " \n " }, ["label"]],
    ["untrimmed label", { label: " padded" }, ["label"]],
    ["overlong label", { label: "x".repeat(BOOKMARK_LABEL_MAX_LENGTH + 1) }, ["label"]],
  ])("rejects a %s with a safe path", (_name, override, path) => {
    expect(validateBookmark({ ...bookmark, ...override })).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", code: "validation_error", path },
    });
  });

  it("measures label length in code points", () => {
    expect(validateBookmark({ ...bookmark, label: "😀".repeat(BOOKMARK_LABEL_MAX_LENGTH) }).ok).toBe(true);
  });
});

describe("createBookmark (SF-4)", () => {
  it("stores document ID, block ID, creation time and a trimmed label", () => {
    expect(createBookmark({ document, blockId: "block-1", label: "  Start here  " }, dependencies("bm"))).toEqual({
      ok: true,
      value: { id: "bm-1", documentId: "document-1", blockId: "block-1", createdAt: timestamp, label: "Start here" },
    });
    expect(createBookmark({ document, blockId: "block-1" }, dependencies("bm"))).toEqual({
      ok: true,
      value: { id: "bm-1", documentId: "document-1", blockId: "block-1", createdAt: timestamp },
    });
  });

  it("rejects a missing block, a blank label and an invalid clock", () => {
    expect(createBookmark({ document, blockId: "missing" }, dependencies())).toMatchObject({
      ok: false,
      error: { kind: "ReferenceIntegrityError", path: ["blockId"] },
    });
    expect(createBookmark({ document, blockId: "block-1", label: "   " }, dependencies())).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", path: ["label"] },
    });
    expect(createBookmark({ document, blockId: "block-1" }, dependencies("id", "invalid"))).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", path: ["createdAt"] },
    });
  });
});

describe("bookmark reference integrity (SF-4)", () => {
  it("resolves the referenced block and its index", () => {
    expect(resolveBookmark(document, bookmark)).toEqual({
      ok: true,
      value: { bookmark, block: document.blocks[1], blockIndex: 1 },
    });
  });

  it("reports a missing document or block with a path relative to the bookmark", () => {
    expect(resolveBookmark(undefined, bookmark)).toMatchObject({
      ok: false,
      error: { kind: "ReferenceIntegrityError", code: "reference_integrity_error", path: ["documentId"] },
    });
    expect(resolveBookmark(document, { ...bookmark, documentId: "other" })).toMatchObject({
      ok: false,
      error: { path: ["documentId"] },
    });
    expect(resolveBookmark(document, { ...bookmark, blockId: "gone" })).toMatchObject({ ok: false, error: { path: ["blockId"] } });
  });

  it("locates the first invalid bookmark under the caller's base path", () => {
    const bookmarks = [bookmark, { ...bookmark, id: "bookmark-2", blockId: "gone" }];
    expect(validateBookmarkReferences(document, bookmarks, ["bookmarks"])).toMatchObject({
      ok: false,
      error: { kind: "ReferenceIntegrityError", path: ["bookmarks", 1, "blockId"] },
    });
    expect(validateBookmarkReferences(document, [bookmark])).toEqual({ ok: true, value: [bookmark] });
  });
});

describe("bookmark resolution stability (SF-4 acceptance property)", () => {
  // Original blocks have unique IDs and unique texts; inserted blocks use a disjoint text
  // alphabet, so content-based ID reuse in updateDocument cannot confuse them.
  const originalTexts = fc.uniqueArray(fc.stringMatching(/^[a-z][a-z ]{0,20}$/), {
    minLength: 1,
    maxLength: 10,
    selector: (text) => text.trim().replace(/\s+/gu, " "),
  });
  const insertedTexts = fc.array(fc.stringMatching(/^[A-Z][A-Z0-9 ]{0,20}$/), { maxLength: 5 });

  it("keeps a bookmark resolvable to the same block when unrelated blocks are inserted or removed", () => {
    fc.assert(
      fc.property(
        originalTexts,
        fc.nat(),
        fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }),
        insertedTexts,
        fc.array(fc.nat(), { minLength: 5, maxLength: 5 }),
        (texts, bookmarkSeed, keepMask, inserts, insertPositions) => {
          const deps = dependencies("gen");
          const created = createDocument(
            { title: "Generated", blocks: texts.map((text) => ({ kind: "paragraph", text, source })) },
            deps,
          );
          if (!created.ok) throw new Error("fixture must be valid");
          const original = created.value;
          const target = original.blocks[bookmarkSeed % original.blocks.length]!;

          const made = createBookmark({ document: original, blockId: target.id, label: "Saved" }, deps);
          if (!made.ok) throw new Error("bookmark must be valid");

          // Keep the bookmarked block, randomly drop others, then insert new blocks anywhere.
          const drafts: BlockDraft[] = original.blocks
            .filter((block, index) => block.id === target.id || keepMask[index] === true)
            .map((block) => ({ kind: block.kind, text: block.text, source: block.source }));
          inserts.forEach((text, index) => {
            drafts.splice(insertPositions[index]! % (drafts.length + 1), 0, { kind: "paragraph", text, source });
          });

          const updated = updateDocument(original, { blocks: drafts }, deps);
          if (!updated.ok) throw new Error("update must be valid");

          const resolved = resolveBookmark(updated.value, made.value);
          expect(resolved.ok).toBe(true);
          if (!resolved.ok) return;
          expect(resolved.value.block).toEqual(target);
          expect(updated.value.blocks[resolved.value.blockIndex]).toEqual(target);
        },
      ),
      { numRuns: 200 },
    );
  });
});
