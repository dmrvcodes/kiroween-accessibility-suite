import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createTransferBundle, deserializeTransferBundle, serializeTransferBundle, validateTransferBundle } from "./transfer-bundle";
import type { AccessibleDocument, Bookmark, TransferBundleV1 } from "./types";

const timestamp = "2026-11-19T12:00:00.000Z";

function documentFixture(overrides: Partial<AccessibleDocument> = {}): AccessibleDocument {
  return {
    schemaVersion: 1,
    id: "document-1",
    title: "Lecture transcript",
    createdAt: timestamp,
    updatedAt: timestamp,
    blocks: [
      {
        id: "block-1",
        kind: "caption",
        text: "A finalized caption.",
        source: {
          sourceUrl: "https://example.test/lecture",
          sourceType: "media",
          startSeconds: 3,
          endSeconds: 5,
        },
      },
    ],
    ...overrides,
  };
}

function bundleFixture(overrides: Partial<TransferBundleV1> = {}): TransferBundleV1 {
  return {
    format: "kiroween-accessibility-bundle",
    schemaVersion: 1,
    exportedAt: timestamp,
    sourceApp: "captions",
    document: documentFixture(),
    bookmarks: [],
    ...overrides,
  };
}

describe("portable transfer bundles (SF-2, SF-4, SF-6, SF-9, SF-10)", () => {
  it("allowlists export data and preserves a valid resume target", () => {
    const document = Object.assign(documentFixture(), { internalAudioHandle: "must-not-export" });
    const bookmarks: Bookmark[] = [
      { id: "bookmark-1", documentId: "document-1", blockId: "block-1", createdAt: timestamp },
      { id: "other-document-bookmark", documentId: "other", blockId: "other-block", createdAt: timestamp },
    ];

    const exported = createTransferBundle({
      exportedAt: timestamp,
      sourceApp: "captions",
      document,
      bookmarks,
      resumeTarget: { blockId: "block-1" },
    });

    expect(exported).toEqual({
      ok: true,
      value: expect.objectContaining({ resumeTarget: { blockId: "block-1" }, bookmarks: [bookmarks[0]] }),
    });
    if (exported.ok) {
      expect(exported.value).not.toHaveProperty("internalAudioHandle");
      expect(serializeTransferBundle(exported.value)).toEqual({ ok: true, value: expect.any(String) });
    }
  });

  it("rejects unsupported schemas, malformed documents, invalid references, and invalid ranges", () => {
    expect(validateTransferBundle({ ...bundleFixture(), schemaVersion: 2 })).toMatchObject({
      ok: false,
      error: { kind: "UnsupportedSchemaError", schemaVersion: 2 },
    });

    expect(validateTransferBundle(bundleFixture({ resumeTarget: { blockId: "missing" } }))).toMatchObject({
      ok: false,
      error: { kind: "ReferenceIntegrityError", path: ["resumeTarget", "blockId"] },
    });

    expect(
      validateTransferBundle(
        bundleFixture({
          bookmarks: [{ id: "b", documentId: "document-1", blockId: "missing", createdAt: timestamp }],
        }),
      ),
    ).toMatchObject({ ok: false, error: { kind: "ReferenceIntegrityError", path: ["bookmarks", 0, "blockId"] } });

    expect(
      validateTransferBundle(
        bundleFixture({ preferences: { fontScale: 5, lineHeight: 1.5, theme: "dark", reduceMotion: false } }),
      ),
    ).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["preferences", "fontScale"] } });

    expect(
      validateTransferBundle(
        bundleFixture({
          document: documentFixture({
            blocks: [
              { ...documentFixture().blocks[0]!, id: "same" },
              { ...documentFixture().blocks[0]!, id: "same" },
            ],
          }),
        }),
      ),
    ).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["document", "blocks", 1, "id"] } });

    expect(
      validateTransferBundle(
        bundleFixture({
          document: documentFixture({
            blocks: [
              {
                ...documentFixture().blocks[0]!,
                source: {
                  sourceUrl: "https://example.test/lecture",
                  sourceType: "media",
                  startSeconds: 10,
                  endSeconds: 2,
                },
              },
            ],
          }),
        }),
      ),
    ).toMatchObject({ ok: false, error: { kind: "ValidationError", path: ["document", "blocks", 0, "source", "endSeconds"] } });
  });

  it("does not accept malformed JSON or unallowlisted transport fields", () => {
    expect(deserializeTransferBundle("not JSON")).toMatchObject({ ok: false, error: { kind: "ValidationError" } });
    expect(validateTransferBundle({ ...bundleFixture(), rawAudio: "secret" })).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", path: [] },
    });
  });

  it("reports validation errors with a safe path and message that never echo payload values (SF-2, SF-9)", () => {
    const secret = "SECRET-transcript-token";
    const block = documentFixture().blocks[0]!;
    const invalidInputs: unknown[] = [
      { ...bundleFixture(), sourceApp: secret },
      { ...bundleFixture(), exportedAt: secret },
      bundleFixture({ document: documentFixture({ blocks: [{ ...block, kind: secret as "caption" }] }) }),
      bundleFixture({ document: documentFixture({ blocks: [{ ...block, source: { ...block.source, sourceUrl: secret } }] }) }),
      bundleFixture({ document: documentFixture({ blocks: [{ ...block, id: secret }, { ...block, id: secret, text: secret }] }) }),
      bundleFixture({ resumeTarget: { blockId: secret } }),
      bundleFixture({ bookmarks: [{ id: "b", documentId: "document-1", blockId: secret, createdAt: timestamp }] }),
      { ...bundleFixture(), document: { ...documentFixture(), [secret]: secret } },
    ];
    for (const input of invalidInputs) {
      const result = validateTransferBundle(input);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.kind).not.toBe("UnsupportedSchemaError");
      if (result.error.kind === "UnsupportedSchemaError") continue;
      expect(result.error.path.every((part) => typeof part === "number" || /^[A-Za-z]+$/.test(part))).toBe(true);
      expect(result.error.message.length).toBeGreaterThan(0);
      expect(JSON.stringify(result.error)).not.toContain(secret);
    }
  });
  it("round-trips generated valid documents without losing identifiers, timestamps, sources, or resume targets", () => {
    const identifier = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
    const text = fc.stringMatching(/^[A-Za-z0-9][ A-Za-z0-9.,!?-]{0,30}$/);
    const blockArbitrary = fc.record({
      id: identifier,
      kind: fc.constantFrom<"heading" | "paragraph" | "list-item" | "quote" | "caption">(
        "heading",
        "paragraph",
        "list-item",
        "quote",
        "caption",
      ),
      text,
      sourceUrl: fc.constantFrom("https://example.test/a", "https://example.test/b"),
      sourceType: fc.constantFrom<"web-page" | "media" | "transcript">("web-page", "media", "transcript"),
      start: fc.integer({ min: 0, max: 10_000 }),
      duration: fc.integer({ min: 0, max: 600 }),
    });

    const labelArbitrary = fc.option(fc.stringMatching(/^[A-Za-z0-9](?:[ A-Za-z0-9.-]{0,30}[A-Za-z0-9])?$/), { nil: undefined });
    const preferencesArbitrary = fc.option(
      fc.record({
        fontScale: fc.double({ min: 0.8, max: 3, noNaN: true }),
        lineHeight: fc.double({ min: 1, max: 3, noNaN: true }),
        theme: fc.constantFrom<"light" | "dark" | "high-contrast">("light", "dark", "high-contrast"),
        reduceMotion: fc.boolean(),
      }),
      { nil: undefined },
    );

    fc.assert(
      fc.property(
        fc.uniqueArray(blockArbitrary, { selector: (block) => block.id, minLength: 1, maxLength: 8 }),
        fc.array(fc.tuple(fc.nat(), labelArbitrary), { maxLength: 4 }),
        preferencesArbitrary,
        (blocks, bookmarkSeeds, preferences) => {
        const document: AccessibleDocument = {
          schemaVersion: 1,
          id: "generated-document",
          title: "Generated document",
          createdAt: timestamp,
          updatedAt: timestamp,
          blocks: blocks.map((block) => ({
            id: block.id,
            kind: block.kind,
            text: block.text,
            source: {
              sourceUrl: block.sourceUrl,
              sourceType: block.sourceType,
              startSeconds: block.start,
              endSeconds: block.start + block.duration,
            },
          })),
        };
        const bookmarks: Bookmark[] = bookmarkSeeds.map(([seed, label], index) => ({
          id: `bookmark-${index}`,
          documentId: document.id,
          blockId: document.blocks[seed % document.blocks.length]!.id,
          createdAt: timestamp,
          ...(label === undefined ? {} : { label }),
        }));
        const exported = createTransferBundle({
          exportedAt: timestamp,
          sourceApp: "captions",
          document,
          bookmarks,
          ...(preferences === undefined ? {} : { preferences }),
          resumeTarget: { blockId: document.blocks.at(-1)!.id },
        });
        expect(exported.ok).toBe(true);
        if (!exported.ok) return;
        expect(exported.value.bookmarks).toEqual(bookmarks);
        expect(exported.value.preferences).toEqual(preferences);

        const serialized = serializeTransferBundle(exported.value);
        expect(serialized.ok).toBe(true);
        if (!serialized.ok) return;

        expect(deserializeTransferBundle(serialized.value)).toEqual(exported);
        },
      ),
      { numRuns: 100 },
    );
  });
});
