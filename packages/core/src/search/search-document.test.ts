import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateDocument, type AccessibleDocument, type BlockKind, type SourceReference } from "../documents/document";
import { SEARCH_EXCERPT_MAX_LENGTH, normalizeSearchText, searchDocument, type BlockSearchHit, type SearchRange } from "./search-document";

const pageSource: SourceReference = { sourceUrl: "https://example.test/lesson", sourceType: "web-page" };

interface BlockSpec {
  readonly text: string;
  readonly kind?: BlockKind;
  readonly source?: SourceReference;
}

function documentOf(blocks: readonly (string | BlockSpec)[]): AccessibleDocument {
  const result = validateDocument({
    schemaVersion: 1,
    id: "doc-1",
    title: "Lesson",
    createdAt: "2026-11-23T10:00:00.000Z",
    updatedAt: "2026-11-23T10:00:00.000Z",
    blocks: blocks.map((block, index) => {
      const spec = typeof block === "string" ? { text: block } : block;
      return { id: `block-${index}`, kind: spec.kind ?? "paragraph", text: spec.text, source: spec.source ?? pageSource };
    }),
  });
  if (!result.ok) throw new Error(`invalid fixture: ${result.error.message}`);
  return result.value;
}

function matchedTexts(document: AccessibleDocument, hit: BlockSearchHit): string[] {
  const text = document.blocks[hit.blockIndex]?.text ?? "";
  return hit.ranges.map((range) => text.slice(range.start, range.end));
}

function onlyHit(document: AccessibleDocument, query: string): BlockSearchHit {
  const { hits } = searchDocument(document, query);
  expect(hits).toHaveLength(1);
  const [hit] = hits;
  if (hit === undefined) throw new Error("expected one hit");
  return hit;
}

function graphemeBoundaries(text: string): Set<number> {
  const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
  return new Set([...Array.from(segmenter.segment(text), (segment) => segment.index), text.length]);
}

describe("searchDocument normalization", () => {
  it("matches regardless of case and reports ranges in the original text", () => {
    const document = documentOf(["Photosynthesis converts light."]);
    const hit = onlyHit(document, "PHOTOSYNTHESIS");
    expect(hit.ranges).toEqual([{ start: 0, end: 14 }]);
    expect(searchDocument(document, "photosynthesis")).toEqual(searchDocument(document, "PhotoSynthesis"));
  });

  it("folds NFKC compatibility characters in both directions", () => {
    const ligatureText = documentOf(["The \uFB01ne print"]);
    expect(matchedTexts(ligatureText, onlyHit(ligatureText, "fine"))).toEqual(["\uFB01ne"]);
    const plainText = documentOf(["The fine print"]);
    expect(matchedTexts(plainText, onlyHit(plainText, "\uFB01"))).toEqual(["fi"]);
    const fullWidth = documentOf(["Unit \uFF21\uFF22\uFF23 review"]);
    expect(matchedTexts(fullWidth, onlyHit(fullWidth, "abc"))).toEqual(["\uFF21\uFF22\uFF23"]);
  });

  it("expands a match inside a multi-character fold to the whole original grapheme", () => {
    const document = documentOf(["\uFB01 and \uFB00"]);
    const hit = onlyHit(document, "f");
    // "f" occurs inside "ﬁ" and twice inside "ﬀ"; the two "ﬀ" occurrences merge into one range.
    expect(matchedTexts(document, hit)).toEqual(["\uFB01", "\uFB00"]);
    expect(hit.ranges).toEqual([{ start: 0, end: 1 }, { start: 6, end: 7 }]);
  });

  it("treats composed and decomposed combining marks as equal", () => {
    const document = documentOf(["Cafe\u0301 au lait"]);
    expect(onlyHit(document, "caf\u00e9").ranges).toEqual([{ start: 0, end: 5 }]);
    expect(onlyHit(document, "CAF\u00c9").ranges).toEqual([{ start: 0, end: 5 }]);
    expect(searchDocument(document, "cafe").hits).toEqual([]);
  });

  it("applies locale-independent full case folding for ß and final sigma", () => {
    const document = documentOf(["Die Straße", "ΟΔΟΣ οδος"]);
    expect(searchDocument(document, "STRASSE").hits.map((hit) => hit.blockId)).toEqual(["block-0"]);
    const greek = searchDocument(document, "οδοσ").hits[0];
    expect(greek?.ranges).toEqual([{ start: 0, end: 4 }, { start: 5, end: 9 }]);
  });

  it("keeps emoji sequences intact", () => {
    const family = "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}";
    const document = documentOf([`Group ${family} work`]);
    const hit = onlyHit(document, family);
    expect(matchedTexts(document, hit)).toEqual([family]);
    expect(hit.excerpt.text).toBe(`Group ${family} work`);
  });

  it("collapses whitespace runs in query and text", () => {
    const document = documentOf(["fine\n\n  print"]);
    expect(onlyHit(document, "  fine \t print ").ranges).toEqual([{ start: 0, end: 13 }]);
    expect(normalizeSearchText("  Fine\u00a0\u3000PRINT\n")).toBe("fine print");
  });
});

describe("searchDocument matches", () => {
  it("returns every non-overlapping occurrence left to right", () => {
    const document = documentOf(["the cat and the hat", "aaaa", "aaa"]);
    expect(searchDocument(document, "the").hits[0]?.ranges).toEqual([{ start: 0, end: 3 }, { start: 12, end: 15 }]);
    const runs = searchDocument(document, "aa").hits;
    expect(runs.map((hit) => hit.ranges)).toEqual([
      [{ start: 0, end: 2 }, { start: 2, end: 4 }],
      [{ start: 0, end: 2 }],
    ]);
  });

  it("returns hits in document order with block references, kind and source time", () => {
    const media = (startSeconds: number): SourceReference => ({
      sourceUrl: "https://example.test/video",
      sourceType: "transcript",
      startSeconds,
      endSeconds: startSeconds + 4,
    });
    const document = documentOf([
      { text: "Cells", kind: "heading" },
      { text: "Cells divide.", kind: "caption", source: media(10) },
      { text: "Nothing here" },
      { text: "Audio missing: cells", kind: "gap", source: media(20) },
      { text: "More cells", kind: "list-item" },
    ]);
    const result = searchDocument(document, "cells");
    expect(result.documentId).toBe("doc-1");
    expect(result.query).toBe("cells");
    expect(result.truncated).toBe(false);
    expect(result.hits.map(({ blockId, blockIndex, kind }) => ({ blockId, blockIndex, kind }))).toEqual([
      { blockId: "block-0", blockIndex: 0, kind: "heading" },
      { blockId: "block-1", blockIndex: 1, kind: "caption" },
      { blockId: "block-4", blockIndex: 4, kind: "list-item" },
    ]);
    expect(result.hits[0]).not.toHaveProperty("timeRange");
    expect(result.hits[1]?.timeRange).toEqual({ startSeconds: 10, endSeconds: 14 });

    const withGaps = searchDocument(document, "cells", { includeGaps: true });
    expect(withGaps.hits.map((hit) => hit.blockIndex)).toEqual([0, 1, 3, 4]);
    expect(withGaps.hits[2]?.timeRange).toEqual({ startSeconds: 20, endSeconds: 24 });
  });

  it("limits hits and reports whether more matching blocks exist", () => {
    const document = documentOf(["one cell", "no match", "two cells", "nothing"]);
    expect(searchDocument(document, "cell", { limit: 1 })).toMatchObject({ truncated: true, hits: [{ blockIndex: 0 }] });
    expect(searchDocument(document, "cell", { limit: 2 })).toMatchObject({ truncated: false, hits: [{ blockIndex: 0 }, { blockIndex: 2 }] });
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      expect(() => searchDocument(document, "cell", { limit })).toThrow(RangeError);
    }
  });

  it("returns an empty result for an empty or whitespace-only query without reading blocks", () => {
    const document = documentOf(["Anything"]);
    // Reading `blocks` would throw, so an empty result proves the document was not scanned.
    const unreadable = Object.defineProperty({ ...document }, "blocks", {
      get(): never {
        throw new Error("blocks must not be read");
      },
    });
    for (const query of ["", "   ", "\n\t", "\u3000\u00a0"]) {
      expect(searchDocument(unreadable, query)).toEqual({ documentId: "doc-1", query: "", hits: [], truncated: false });
    }
  });
});

describe("searchDocument excerpts", () => {
  const filler = (count: number): string => "word ".repeat(count);

  it("centers a bounded excerpt on the first match and flags hidden text", () => {
    const text = `${filler(100)}target${filler(100)}`.trim();
    const document = documentOf([text]);
    const { excerpt, ranges } = onlyHit(document, "target");
    expect(excerpt.text.length).toBeLessThanOrEqual(SEARCH_EXCERPT_MAX_LENGTH);
    expect(excerpt.text).toBe(text.slice(excerpt.start, excerpt.end));
    expect(excerpt.text).toMatch(/^\S.*\S$/u);
    expect(excerpt).toMatchObject({ truncatedStart: true, truncatedEnd: true });
    const [highlight] = excerpt.highlights;
    expect(highlight && excerpt.text.slice(highlight.start, highlight.end)).toBe("target");
    expect(ranges[0]?.start).toBe(excerpt.start + (highlight?.start ?? -1));
  });

  it("does not flag the start when the match is at the beginning", () => {
    const document = documentOf([`target ${filler(100)}`]);
    const { excerpt } = onlyHit(document, "target");
    expect(excerpt).toMatchObject({ start: 0, truncatedStart: false, truncatedEnd: true });
    expect(excerpt.text.length).toBeLessThanOrEqual(SEARCH_EXCERPT_MAX_LENGTH);
  });

  it("returns short blocks whole without ellipsis flags", () => {
    const { excerpt } = onlyHit(documentOf(["  A short line. "]), "short");
    expect(excerpt).toEqual({ text: "A short line.", start: 2, end: 15, truncatedStart: false, truncatedEnd: false, highlights: [{ start: 2, end: 7 }] });
  });

  it("starts a match longer than the bound at the match and never splits graphemes", () => {
    const emoji = "\u{1F600}";
    const text = `intro ${emoji.repeat(200)} outro`;
    const document = documentOf([text]);
    const { excerpt } = onlyHit(document, emoji.repeat(100));
    expect(excerpt.start).toBe(6);
    expect(excerpt.text.length).toBeLessThanOrEqual(SEARCH_EXCERPT_MAX_LENGTH);
    expect(excerpt.text.isWellFormed()).toBe(true);
    expect(graphemeBoundaries(text).has(excerpt.end)).toBe(true);
    expect(excerpt).toMatchObject({ truncatedStart: true, truncatedEnd: true });
  });

  it("cuts a single over-long grapheme at a code point boundary", () => {
    const zalgo = `\u{1D400}${"\u0301".repeat(300)}`;
    const document = documentOf([zalgo]);
    const { excerpt } = onlyHit(document, zalgo);
    expect(excerpt.text.length).toBeLessThanOrEqual(SEARCH_EXCERPT_MAX_LENGTH);
    expect(excerpt.text.length).toBeGreaterThan(0);
    expect(excerpt.text.isWellFormed()).toBe(true);
  });
});

describe("searchDocument properties", () => {
  // Graphemes whose search form is a single unit, so every match aligns to original graphemes.
  const singleUnitAlphabet = ["a", "b", "A", "B", "\uFF41", "\uFF22", " ", "\n", "\u00a0", "\u00e9", "e\u0301", "\u00c9", "\u03c2", "\u03a3", "\u03c3", "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}"];
  // Adds graphemes that fold to several characters and arbitrary Unicode graphemes.
  const mixedGrapheme = fc.oneof(
    fc.constantFrom(...singleUnitAlphabet, "\u00df", "\uFB01", "\uFB00", "\u0130", "\u00a8"),
    fc.string({ unit: "grapheme", minLength: 1, maxLength: 1 }),
  );
  const textFrom = (unit: fc.Arbitrary<string>): fc.Arbitrary<string> =>
    fc.array(unit, { minLength: 1, maxLength: 24 }).map((units) => units.join("")).filter((text) => text.trim().length > 0 && normalizeSearchText(text).length > 0);
  const blockKind = fc.constantFrom<BlockKind>("heading", "paragraph", "list-item", "quote", "caption");

  function documentArbitrary(text: fc.Arbitrary<string>): fc.Arbitrary<AccessibleDocument> {
    return fc.array(fc.record({ text, kind: blockKind }), { minLength: 1, maxLength: 8 }).map(documentOf);
  }

  /** A query that is either a grapheme slice of some block or a short independent string. */
  function queryFor(document: AccessibleDocument, unit: fc.Arbitrary<string>): fc.Arbitrary<string> {
    const slices = document.blocks.map((block) => {
      const graphemes = Array.from(new Intl.Segmenter("und", { granularity: "grapheme" }).segment(block.text), (segment) => segment.segment);
      return fc
        .tuple(fc.nat(graphemes.length - 1), fc.integer({ min: 1, max: 6 }))
        .map(([start, length]) => graphemes.slice(start, start + length).join(""));
    });
    return fc.oneof(...slices, fc.array(unit, { minLength: 1, maxLength: 3 }).map((units) => units.join("")));
  }

  const caseAndNormalizationVariants = (query: string): string[] => [
    query.toUpperCase(),
    query.toLowerCase(),
    query.normalize("NFD"),
    query.normalize("NFKD"),
    query.replace(/[!-~]/gu, (char) => String.fromCodePoint((char.codePointAt(0) ?? 0) + 0xfee0)),
  ];

  const sliceOf = (text: string, range: SearchRange): string => text.slice(range.start, range.end);

  it("returns hits in strict document order and finds every matching block", () => {
    // **Validates: Requirements SF-5**
    fc.assert(
      fc.property(
        documentArbitrary(textFrom(mixedGrapheme)).chain((document) => fc.tuple(fc.constant(document), queryFor(document, mixedGrapheme))),
        ([document, query]) => {
          const { hits } = searchDocument(document, query);
          const normalized = normalizeSearchText(query);
          const expected = normalized.length === 0
            ? []
            : document.blocks.flatMap((block, index) => (normalizeSearchText(block.text).includes(normalized) ? [index] : []));
          expect(hits.map((hit) => hit.blockIndex)).toEqual(expected);
          for (const hit of hits) {
            expect(hit.blockId).toBe(document.blocks[hit.blockIndex]?.id);
            for (let index = 1; index < hit.ranges.length; index += 1) {
              expect(hit.ranges[index]?.start).toBeGreaterThanOrEqual(hit.ranges[index - 1]?.end ?? Infinity);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("maps every range to original text whose search form equals the query", () => {
    // **Validates: Requirements SF-5**
    const unit = fc.constantFrom(...singleUnitAlphabet);
    fc.assert(
      fc.property(
        documentArbitrary(textFrom(unit)).chain((document) => fc.tuple(fc.constant(document), queryFor(document, unit))),
        ([document, query]) => {
          const normalized = normalizeSearchText(query);
          for (const hit of searchDocument(document, query).hits) {
            const text = document.blocks[hit.blockIndex]?.text ?? "";
            for (const range of hit.ranges) {
              expect(normalizeSearchText(sliceOf(text, range))).toBe(normalized);
            }
            expect(hit.excerpt.text.length).toBeLessThanOrEqual(SEARCH_EXCERPT_MAX_LENGTH);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("maps every range to original graphemes whose search form contains the query (fallback for multi-character folds)", () => {
    // **Validates: Requirements SF-5**
    fc.assert(
      fc.property(
        documentArbitrary(textFrom(mixedGrapheme)).chain((document) => fc.tuple(fc.constant(document), queryFor(document, mixedGrapheme))),
        ([document, query]) => {
          const normalized = normalizeSearchText(query);
          for (const hit of searchDocument(document, query).hits) {
            const text = document.blocks[hit.blockIndex]?.text ?? "";
            const boundaries = graphemeBoundaries(text);
            for (const range of hit.ranges) {
              expect(boundaries.has(range.start) && boundaries.has(range.end)).toBe(true);
              expect(normalizeSearchText(sliceOf(text, range))).toContain(normalized);
            }
            expect(hit.excerpt.text.isWellFormed()).toBe(true);
            expect(hit.excerpt.text.length).toBeLessThanOrEqual(SEARCH_EXCERPT_MAX_LENGTH);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("returns the same logical matches for queries that differ only by case or Unicode normalization", () => {
    // **Validates: Requirements SF-5**
    const unit = fc.constantFrom(...singleUnitAlphabet, "\u00df", "\uFB01", "\uFB00", "\u0130", "c", "D");
    fc.assert(
      fc.property(
        documentArbitrary(textFrom(mixedGrapheme)).chain((document) => fc.tuple(fc.constant(document), queryFor(document, unit))),
        ([document, query]) => {
          const baseline = searchDocument(document, query);
          for (const variant of caseAndNormalizationVariants(query)) {
            expect(searchDocument(document, variant)).toEqual(baseline);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
