import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createTransferBundle, deserializeTransferBundle, serializeTransferBundle } from "../transfer/transfer-bundle";
import {
  createDocument,
  updateDocument,
  validateDocument,
  type BlockDraft,
  type Clock,
  type DocumentDependencies,
  type IdGenerator,
  type SourceReference,
} from "./document";
import { blockKinds, normalizeText, sourceTypes } from "./document.schema";

const timestamp = "2026-11-23T10:00:00.000Z";
const later = "2026-11-23T10:05:00.000Z";
const mediaSource: SourceReference = {
  sourceUrl: "https://example.test/lecture",
  sourceType: "media",
  startSeconds: 3,
  endSeconds: 5,
};

function fixedClock(iso: string): Clock {
  return { now: () => new Date(iso) };
}

function sequentialIds(prefix = "id"): IdGenerator {
  let counter = 0;
  return { next: () => `${prefix}-${++counter}` };
}

function dependencies(iso = timestamp, prefix = "id"): DocumentDependencies {
  return { clock: fixedClock(iso), ids: sequentialIds(prefix) };
}

function documentFixture(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: "document-1",
    title: "Lecture transcript",
    createdAt: timestamp,
    updatedAt: timestamp,
    blocks: [{ id: "block-1", kind: "caption", text: "A finalized caption.", source: { ...mediaSource } }],
  };
}

function withBlock(block: Record<string, unknown>): Record<string, unknown> {
  return { ...documentFixture(), blocks: [{ id: "block-1", kind: "paragraph", text: "Text", source: { ...mediaSource }, ...block }] };
}

function withSource(source: Record<string, unknown>): Record<string, unknown> {
  return withBlock({ source: { sourceUrl: "https://example.test/lecture", sourceType: "media", ...source } });
}

describe("document validation (SF-1, SF-2)", () => {
  it("accepts a valid document and returns an allowlisted copy", () => {
    const input = documentFixture();
    const result = validateDocument(input);
    expect(result).toEqual({ ok: true, value: input });
    if (result.ok) expect(result.value).not.toBe(input);
  });

  it("rejects duplicate block identifiers at the duplicate's path", () => {
    const block = { id: "same", kind: "paragraph", text: "Text", source: { ...mediaSource } };
    expect(validateDocument({ ...documentFixture(), blocks: [block, { ...block }] })).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", code: "validation_error", path: ["blocks", 1, "id"] },
    });
  });

  it("rejects text and titles that are empty after NFKC and whitespace normalization", () => {
    for (const text of ["", "   ", "\u00a0\t\n", "\u3000\u2003"]) {
      expect(validateDocument(withBlock({ text }))).toMatchObject({ ok: false, error: { path: ["blocks", 0, "text"] } });
    }
    expect(validateDocument({ ...documentFixture(), title: " \u00a0 " })).toMatchObject({ ok: false, error: { path: ["title"] } });
    expect(normalizeText("  \uFB01ne\u00a0\u00a0print\n")).toBe("fine print");
  });

  it("rejects blank identifiers", () => {
    expect(validateDocument(withBlock({ id: "  " }))).toMatchObject({ ok: false, error: { path: ["blocks", 0, "id"] } });
    expect(validateDocument({ ...documentFixture(), id: "" })).toMatchObject({ ok: false, error: { path: ["id"] } });
  });

  it("requires finite, non-negative, ordered and complete media ranges", () => {
    const invalid: [Record<string, unknown>, string][] = [
      [{ startSeconds: -1, endSeconds: 2 }, "startSeconds"],
      [{ startSeconds: 1, endSeconds: Number.POSITIVE_INFINITY }, "endSeconds"],
      [{ startSeconds: 10, endSeconds: 2 }, "endSeconds"],
      [{ startSeconds: 1 }, "endSeconds"],
      [{ endSeconds: 1 }, "startSeconds"],
    ];
    for (const [range, field] of invalid) {
      expect(validateDocument(withSource(range))).toMatchObject({ ok: false, error: { path: ["blocks", 0, "source", field] } });
    }
    expect(validateDocument(withSource({ startSeconds: 4, endSeconds: 4 })).ok).toBe(true);
    expect(validateDocument(withSource({ sourceType: "web-page" })).ok).toBe(true);
  });

  it("requires gap blocks to cover a positive time range", () => {
    const gap = { kind: "gap", text: "Audio unavailable" };
    expect(validateDocument(withBlock({ ...gap, source: { sourceUrl: "https://example.test/a", sourceType: "media" } }))).toMatchObject({
      ok: false,
      error: { path: ["blocks", 0, "source", "startSeconds"] },
    });
    expect(validateDocument(withBlock({ ...gap, source: { ...mediaSource, startSeconds: 5, endSeconds: 5 } }))).toMatchObject({
      ok: false,
      error: { path: ["blocks", 0, "source", "endSeconds"] },
    });
    expect(validateDocument(withBlock({ ...gap, source: { ...mediaSource } })).ok).toBe(true);
  });

  it("accepts only http and https source URLs", () => {
    for (const sourceUrl of ["not a url", "javascript:alert(1)", "data:text/plain,hi", "file:///etc/passwd"]) {
      expect(validateDocument(withSource({ sourceUrl }))).toMatchObject({ ok: false, error: { path: ["blocks", 0, "source", "sourceUrl"] } });
    }
    expect(validateDocument(withSource({ sourceUrl: "http://localhost:5173/lesson" })).ok).toBe(true);
  });

  it("requires UTC ISO-8601 timestamps", () => {
    for (const createdAt of ["2026-11-23T12:00:00+02:00", "2026-11-23", "yesterday"]) {
      expect(validateDocument({ ...documentFixture(), createdAt })).toMatchObject({ ok: false, error: { path: ["createdAt"] } });
    }
  });

  it("rejects unknown fields and reports unsupported schema versions distinctly", () => {
    expect(validateDocument({ ...documentFixture(), rawAudio: "secret" })).toMatchObject({ ok: false, error: { kind: "ValidationError", path: [] } });
    expect(validateDocument(withBlock({ html: "<b>x</b>" }))).toMatchObject({ ok: false, error: { path: ["blocks", 0] } });
    expect(validateDocument({ ...documentFixture(), schemaVersion: 2 })).toMatchObject({
      ok: false,
      error: { kind: "UnsupportedSchemaError", schemaVersion: 2 },
    });
    expect(validateDocument("document")).toMatchObject({ ok: false, error: { kind: "ValidationError" } });
  });
});

describe("heading levels and source links (SF-1, SF-2)", () => {
  const web = { sourceUrl: "https://example.test/a", sourceType: "web-page" };

  it("accepts levels 1-6 on heading blocks only", () => {
    for (const level of [1, 6]) expect(validateDocument(withBlock({ kind: "heading", level, source: web })).ok).toBe(true);
    for (const level of [0, 7, 2.5, "2"]) {
      expect(validateDocument(withBlock({ kind: "heading", level, source: web }))).toMatchObject({ ok: false, error: { path: ["blocks", 0, "level"] } });
    }
    expect(validateDocument(withBlock({ kind: "paragraph", level: 2, source: web }))).toMatchObject({ ok: false, error: { path: ["blocks", 0, "level"] } });
  });

  it("accepts only non-blank http(s) links without extra fields and never on gaps", () => {
    const link = { text: "WCAG", href: "https://www.w3.org/TR/WCAG22/" };
    expect(validateDocument(withBlock({ links: [link], source: web }))).toMatchObject({ ok: true, value: { blocks: [{ links: [link] }] } });
    for (const href of ["javascript:alert(1)", "data:text/html,<b>x</b>", "/relative", "file:///etc/passwd"]) {
      expect(validateDocument(withBlock({ links: [{ text: "x", href }], source: web }))).toMatchObject({
        ok: false,
        error: { path: ["blocks", 0, "links", 0, "href"] },
      });
    }
    expect(validateDocument(withBlock({ links: [{ text: " ", href: link.href }], source: web })).ok).toBe(false);
    expect(validateDocument(withBlock({ links: [{ ...link, onclick: "x" }], source: web })).ok).toBe(false);
    expect(validateDocument(withBlock({ kind: "gap", text: "Missing", links: [link], source: { ...mediaSource } }))).toMatchObject({
      ok: false,
      error: { path: ["blocks", 0, "links"] },
    });
  });

  it("treats a changed level or link list as a changed block on update", () => {
    const source = { sourceUrl: "https://example.test/a", sourceType: "web-page" } as const;
    const heading: BlockDraft = { kind: "heading", text: "Intro", level: 2, source };
    const paragraph: BlockDraft = { kind: "paragraph", text: "See WCAG.", links: [{ text: "WCAG", href: "https://w3.org/" }], source };
    const created = createDocument({ title: "Doc", blocks: [heading, paragraph] }, dependencies());
    if (!created.ok) throw new Error("fixture must be valid");
    const same = updateDocument(created.value, { blocks: [heading, paragraph] }, dependencies(later, "new"));
    expect(same.ok && same.value.blocks.map((block) => block.id)).toEqual(["id-2", "id-3"]);
    const changed = updateDocument(
      created.value,
      { blocks: [{ ...heading, level: 3 }, { ...paragraph, links: [{ text: "WCAG", href: "https://w3.org/TR/" }] }] },
      dependencies(later, "new"),
    );
    expect(changed.ok && changed.value.blocks.map((block) => block.id)).toEqual(["new-1", "new-2"]);
  });
});

describe("document creation and update (SF-1)", () => {
  const drafts: BlockDraft[] = [
    { kind: "heading", text: "Lesson", source: { sourceUrl: "https://example.test/a", sourceType: "web-page" } },
    { kind: "paragraph", text: "First paragraph.", source: { sourceUrl: "https://example.test/a", sourceType: "web-page" } },
    { id: "session-1:segment-1", kind: "caption", text: "Hello.", source: mediaSource },
  ];

  it("assigns injected identifiers, schema version and timestamps", () => {
    expect(createDocument({ title: "Lesson", blocks: drafts }, dependencies())).toEqual({
      ok: true,
      value: {
        schemaVersion: 1,
        id: "id-1",
        title: "Lesson",
        createdAt: timestamp,
        updatedAt: timestamp,
        blocks: [
          { ...drafts[0], id: "id-2" },
          { ...drafts[1], id: "id-3" },
          { ...drafts[2], id: "session-1:segment-1" },
        ],
      },
    });
  });

  it("returns a validation error for invalid drafts or an invalid clock", () => {
    expect(createDocument({ title: "Lesson", blocks: [{ ...drafts[1]!, text: " " }] }, dependencies())).toMatchObject({
      ok: false,
      error: { kind: "ValidationError", path: ["blocks", 0, "text"] },
    });
    expect(createDocument({ title: "Lesson", blocks: [] }, { clock: { now: () => new Date(Number.NaN) }, ids: sequentialIds() })).toMatchObject({
      ok: false,
      error: { kind: "ValidationError" },
    });
  });

  it("preserves IDs of unchanged blocks and generates IDs for changed or new blocks", () => {
    const created = createDocument({ title: "Lesson", blocks: drafts }, dependencies());
    if (!created.ok) throw new Error("fixture must be valid");
    const original = created.value;

    const updated = updateDocument(
      original,
      {
        blocks: [
          { kind: "heading", text: "  Lesson\u00a0", source: drafts[0]!.source },
          { kind: "paragraph", text: "Inserted paragraph.", source: drafts[1]!.source },
          { kind: "paragraph", text: "First paragraph, edited.", source: drafts[1]!.source },
          { id: "session-1:segment-1", kind: "caption", text: "Hello.", source: mediaSource },
        ],
      },
      dependencies(later, "new"),
    );

    expect(updated).toMatchObject({
      ok: true,
      value: { id: original.id, createdAt: timestamp, updatedAt: later, title: "Lesson" },
    });
    if (!updated.ok) return;
    expect(updated.value.blocks.map((block) => block.id)).toEqual(["id-2", "new-1", "new-2", "session-1:segment-1"]);
    expect(updated.value.blocks[0]!.text).toBe("  Lesson\u00a0");
  });

  it("assigns duplicate unchanged blocks their original IDs in order", () => {
    const repeated: BlockDraft = { kind: "list-item", text: "Repeat", source: { sourceUrl: "https://example.test/a", sourceType: "web-page" } };
    const created = createDocument({ title: "List", blocks: [repeated, repeated] }, dependencies());
    if (!created.ok) throw new Error("fixture must be valid");
    const updated = updateDocument(created.value, { blocks: [repeated, repeated, repeated] }, dependencies(later, "new"));
    expect(updated.ok && updated.value.blocks.map((block) => block.id)).toEqual(["id-2", "id-3", "new-1"]);
  });

  it("does not reuse an ID claimed explicitly by another draft", () => {
    const created = createDocument({ title: "Lesson", blocks: drafts.slice(0, 1) }, dependencies());
    if (!created.ok) throw new Error("fixture must be valid");
    const updated = updateDocument(
      created.value,
      { blocks: [drafts[0]!, { ...drafts[1]!, id: "id-2" }] },
      dependencies(later, "new"),
    );
    expect(updated.ok && updated.value.blocks.map((block) => block.id)).toEqual(["new-1", "id-2"]);
  });
});

describe("document properties", () => {
  const sourceArbitrary = (kind: (typeof blockKinds)[number]): fc.Arbitrary<SourceReference> =>
    fc
      .record({
        sourceUrl: fc.constantFrom("https://example.test/a", "http://localhost:5173/lesson"),
        sourceType: fc.constantFrom(...sourceTypes),
        range: kind === "gap"
          ? fc.record({ startMs: fc.nat(10_000_000), durationMs: fc.integer({ min: 1, max: 600_000 }) })
          : fc.option(fc.record({ startMs: fc.nat(10_000_000), durationMs: fc.nat(600_000) }), { nil: undefined }),
      })
      .map(({ sourceUrl, sourceType, range }) => ({
        sourceUrl,
        sourceType,
        ...(range === undefined ? {} : { startSeconds: range.startMs / 1000, endSeconds: (range.startMs + range.durationMs) / 1000 }),
      }));

  const unicodeText = fc.string({ unit: "grapheme", minLength: 1, maxLength: 20 }).filter((text) => normalizeText(text).length > 0);

  const draftArbitrary = (text: fc.Arbitrary<string>): fc.Arbitrary<BlockDraft> =>
    fc.constantFrom(...blockKinds).chain((kind) =>
      fc
        .record({
          kind: fc.constant(kind),
          text,
          source: sourceArbitrary(kind),
          level: kind === "heading" ? fc.option(fc.constantFrom(1, 2, 3, 4, 5, 6), { nil: undefined }) : fc.constant(undefined),
          links: kind === "gap"
            ? fc.constant(undefined)
            : fc.option(fc.array(fc.record({ text, href: fc.constantFrom("https://example.test/x", "http://localhost/y#z") }), { maxLength: 3 }), { nil: undefined }),
        })
        .map(({ level, links, ...rest }): BlockDraft => ({
          ...rest,
          ...(level === undefined ? {} : { level }),
          ...(links === undefined ? {} : { links }),
        })),
    );

  it("created documents always validate and survive a transfer round trip losslessly", () => {
    // **Validates: Requirements SF-1, SF-2, SF-6**
    fc.assert(
      fc.property(unicodeText, fc.array(draftArbitrary(unicodeText), { maxLength: 10 }), (title, drafts) => {
        const created = createDocument({ title, blocks: drafts }, dependencies());
        expect(created.ok).toBe(true);
        if (!created.ok) return;
        expect(validateDocument(JSON.parse(JSON.stringify(created.value)) as unknown)).toEqual(created);

        const bundle = createTransferBundle({ exportedAt: later, sourceApp: "captions", document: created.value, bookmarks: [] });
        expect(bundle.ok).toBe(true);
        if (!bundle.ok) return;
        const serialized = serializeTransferBundle(bundle.value);
        if (!serialized.ok) throw new Error("serialization must succeed");
        const imported = deserializeTransferBundle(serialized.value);
        expect(imported.ok && imported.value.document).toEqual(created.value);
      }),
      { numRuns: 200 },
    );
  });

  it("updates preserve IDs of retained unchanged blocks and assign fresh IDs otherwise", () => {
    // **Validates: Requirements SF-1, SF-4**
    const originalText = fc.stringMatching(/^[A-Za-z0-9][ A-Za-z0-9.,]{0,20}$/);
    const whitespace = fc.constantFrom("", " ", "\u00a0", "\t", "\n ");

    fc.assert(
      fc.property(
        fc.uniqueArray(draftArbitrary(originalText), { minLength: 1, maxLength: 10, selector: (draft) => normalizeText(draft.text) }),
        fc.infiniteStream(fc.record({ keep: fc.boolean(), insertBefore: fc.nat(2), pad: whitespace })),
        (originalDrafts, choices) => {
          const created = createDocument({ title: "Original", blocks: originalDrafts }, dependencies());
          if (!created.ok) throw new Error("generated drafts must be valid");
          const original = created.value;
          const plan = original.blocks.map((block) => ({ block, choice: choices.next().value }));

          let freshCount = 0;
          const nextDrafts: BlockDraft[] = [];
          const expectedIds: (string | "fresh")[] = [];
          for (const { block, choice } of plan) {
            for (let index = 0; index < choice.insertBefore; index += 1) {
              nextDrafts.push({ kind: "paragraph", text: `\u00a7 fresh ${++freshCount}`, source: { sourceUrl: block.source.sourceUrl, sourceType: "web-page" } });
              expectedIds.push("fresh");
            }
            if (choice.keep) {
              // An unchanged block keeps its kind, normalized text, source, level and links.
              const { id: _id, ...unchanged } = block;
              nextDrafts.push({ ...unchanged, text: `${choice.pad}${block.text}${choice.pad}` });
              expectedIds.push(block.id);
            }
          }

          const updated = updateDocument(original, { blocks: nextDrafts }, dependencies(later, "new"));
          expect(updated.ok).toBe(true);
          if (!updated.ok) return;

          const originalIds = new Set(original.blocks.map((block) => block.id));
          updated.value.blocks.forEach((block, index) => {
            const expected = expectedIds[index];
            if (expected === "fresh") {
              expect(originalIds.has(block.id)).toBe(false);
            } else {
              expect(block.id).toBe(expected);
            }
          });
          expect(updated.value).toMatchObject({ id: original.id, createdAt: original.createdAt, updatedAt: later });
        },
      ),
      { numRuns: 200 },
    );
  });
});
