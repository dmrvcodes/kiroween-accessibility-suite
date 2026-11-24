import type { AccessibleDocument, DocumentBlock } from "@accessibility/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { positionDescription } from "../src/reader/block-navigation";
import { activeBlockIndex, canStep, createReadingPosition, moveToBlock, stepPosition } from "../src/reader/reading-position";
import { documentOutline } from "../src/reader/reading-surface";
import { buildTableOfContents, type TableOfContentsEntry } from "../src/reader/table-of-contents";

const SOURCE = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;

function makeDocument(title: string, blocks: readonly Omit<DocumentBlock, "source">[]): AccessibleDocument {
  return {
    schemaVersion: 1,
    id: "doc",
    title,
    createdAt: "2026-11-24T08:00:00.000Z",
    updatedAt: "2026-11-24T08:00:00.000Z",
    blocks: blocks.map((block) => ({ ...block, source: SOURCE })),
  };
}

interface FlatEntry {
  readonly entry: TableOfContentsEntry;
  readonly parent: TableOfContentsEntry | null;
}

function flatten(entries: readonly TableOfContentsEntry[], parent: TableOfContentsEntry | null = null): FlatEntry[] {
  return entries.flatMap((entry) => [{ entry, parent }, ...flatten(entry.children, entry)]);
}

describe("table of contents (R-4)", () => {
  it("nests headings by rendered level and leaves out the title heading", () => {
    const doc = makeDocument("Lesson", [
      { id: "1", kind: "heading", level: 1, text: "Lesson" },
      { id: "2", kind: "paragraph", text: "Intro." },
      { id: "3", kind: "heading", level: 2, text: "Part A" },
      { id: "4", kind: "heading", level: 3, text: "Detail" },
      { id: "5", kind: "heading", level: 2, text: "Part B" },
    ]);
    const toc = buildTableOfContents(doc);
    expect(toc.map((entry) => [entry.text, entry.level, entry.children.map((child) => [child.text, child.level])])).toEqual([
      ["Part A", 2, [["Detail", 3]]],
      ["Part B", 2, []],
    ]);
    expect(buildTableOfContents(makeDocument("Notes", [{ id: "1", kind: "paragraph", text: "No headings." }]))).toEqual([]);
  });

  /** **Validates: Requirements R-4** — TOC order equals heading order; nesting follows levels. */
  it("lists every non-title heading once in document order, each under its nearest lower-level heading", () => {
    const blockArb = fc.oneof(
      fc.record({ kind: fc.constant("heading" as const), level: fc.option(fc.constantFrom(1, 2, 3, 4, 5, 6) as fc.Arbitrary<1 | 2 | 3 | 4 | 5 | 6>, { nil: undefined }) }),
      fc.record({ kind: fc.constantFrom("paragraph" as const, "list-item" as const, "quote" as const) }),
    );
    fc.assert(
      fc.property(fc.array(blockArb, { maxLength: 40 }), fc.boolean(), (specs, titled) => {
        const blocks = specs.map((spec, index) => ({
          id: `b${index}`,
          text: titled && index === 0 ? "Title" : `Block ${index}`,
          ...(spec.kind === "heading" && spec.level !== undefined ? { kind: spec.kind, level: spec.level } : { kind: spec.kind }),
        }));
        const doc = makeDocument("Title", blocks);
        const outline = documentOutline(doc);
        const flat = flatten(buildTableOfContents(doc));
        const headings = doc.blocks.filter((block) => block.kind === "heading" && block.id !== outline.titleBlockId);
        expect(flat.map(({ entry }) => entry.blockId)).toEqual(headings.map((block) => block.id));
        flat.forEach(({ entry, parent }, index) => {
          expect(entry.level).toBe(outline.headingLevel(headings[index] as DocumentBlock));
          const expectedParent = flat.slice(0, index).findLast((candidate) => candidate.entry.level < entry.level)?.entry ?? null;
          expect(parent?.blockId ?? null).toBe(expectedParent?.blockId ?? null);
        });
      }),
    );
  });
});

describe("reading position (R-4)", () => {
  const doc = makeDocument("Lesson", [
    { id: "a", kind: "paragraph", text: "First." },
    { id: "b", kind: "paragraph", text: "Second." },
    { id: "c", kind: "paragraph", text: "Third." },
  ]);

  it("starts without an active block; next begins at the first block and previous is unavailable", () => {
    const start = createReadingPosition(doc);
    expect(start.activeBlockId).toBeNull();
    expect(canStep(start, "previous")).toBe(false);
    expect(stepPosition(start, "previous")).toBe(start);
    expect(stepPosition(start, "next").activeBlockId).toBe("a");
    expect(positionDescription(start)).toBe("No current block yet. Next block starts at the beginning.");
  });

  it("steps through blocks and stops at both ends", () => {
    let position = createReadingPosition(doc, "a");
    expect(positionDescription(position)).toBe("Block 1 of 3. This is the first block.");
    position = stepPosition(stepPosition(position, "next"), "next");
    expect(position.activeBlockId).toBe("c");
    expect(canStep(position, "next")).toBe(false);
    expect(stepPosition(position, "next")).toBe(position);
    expect(positionDescription(position)).toBe("Block 3 of 3. This is the last block.");
    expect(stepPosition(position, "previous").activeBlockId).toBe("b");
    expect(createReadingPosition(makeDocument("One", [{ id: "x", kind: "paragraph", text: "Only." }]), "x").activeBlockId).toBe("x");
    expect(canStep(createReadingPosition(makeDocument("Empty", [])), "next")).toBe(false);
  });

  it("moves to known blocks only and ignores unknown initial blocks", () => {
    const position = createReadingPosition(doc);
    expect(moveToBlock(position, "missing")).toBe(position);
    expect(activeBlockIndex(moveToBlock(position, "b"))).toBe(1);
    expect(createReadingPosition(doc, "missing").activeBlockId).toBeNull();
    expect(Object.isFrozen(position)).toBe(true);
  });
});
