// @vitest-environment jsdom
// Reading and validating Captions transfer bundle files (R-8, SF-10), and the Reader library import.
import type { DocumentBlock, TransferBundleV1 } from "@accessibility/core";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  describeFieldPath,
  importFileErrorText,
  inChronologicalOrder,
  MAX_IMPORT_FILE_BYTES,
  parseBundleText,
  readBundleFile,
  type ImportFileError,
} from "../src/import/bundle-file";
import { bundleJson, CAPTION_BLOCKS, captionsBundle, captionsDocument, CAPTIONS_DOCUMENT_ID } from "./support/captions-bundle";
import { resetReaderStorage, testLibrary, testStorage } from "./support/preference-store";

afterEach(resetReaderStorage);

function errorOf(result: Awaited<ReturnType<typeof readBundleFile>>): ImportFileError {
  if (result.ok) throw new Error("Expected the file to be rejected.");
  return result.error;
}

describe("reading a bundle file", () => {
  it("accepts a Captions bundle and keeps block IDs, ranges and the resume target", async () => {
    const result = await readBundleFile(new Blob([bundleJson()], { type: "application/json" }));
    if (!result.ok) throw new Error(importFileErrorText(result.error));
    expect(result.bundle.document.blocks).toEqual(CAPTION_BLOCKS);
    expect(result.bundle.resumeTarget).toEqual({ blockId: "s1:caption:seg-3" });
  });

  it("rejects a file over 5 MB before reading it", async () => {
    let read = false;
    const file = {
      size: MAX_IMPORT_FILE_BYTES + 1,
      text: () => {
        read = true;
        return Promise.resolve(bundleJson());
      },
    };
    expect(errorOf(await readBundleFile(file))).toEqual({ kind: "too_large", bytes: MAX_IMPORT_FILE_BYTES + 1 });
    expect(read).toBe(false);
    expect(errorOf(await readBundleFile({ size: 10, text: () => Promise.reject(new Error("gone")) }))).toEqual({ kind: "unreadable" });
  });

  it("types invalid JSON, a newer format, damaged content and broken references", () => {
    expect(parseBundleText("{not json")).toEqual({ ok: false, error: { kind: "not_json" } });
    const bundle = JSON.parse(bundleJson()) as Record<string, unknown>;
    expect(parseBundleText(JSON.stringify({ ...bundle, schemaVersion: 2 }))).toEqual({ ok: false, error: { kind: "unsupported_version", schemaVersion: 2 } });

    const tampered = structuredClone(bundle) as { document: { blocks: { source: { startSeconds: number } }[] } };
    tampered.document.blocks[2]!.source.startSeconds = 99;
    expect(parseBundleText(JSON.stringify(tampered))).toEqual({ ok: false, error: { kind: "invalid", location: "document.blocks[2].source.endSeconds" } });
    expect(parseBundleText(JSON.stringify({ ...bundle, resumeTarget: { blockId: "s1:caption:missing" } }))).toEqual({
      ok: false,
      error: { kind: "broken_reference", location: "resumeTarget.blockId" },
    });
    // A leading byte-order mark is ignored.
    expect(parseBundleText(`\uFEFF${bundleJson()}`).ok).toBe(true);
  });

  it("never repeats file content in error text", () => {
    const secret = "SECRET-<script>alert(1)</script>";
    const bundle = JSON.parse(bundleJson()) as Record<string, unknown>;
    const candidates = [
      { ...bundle, [secret]: secret },
      { ...bundle, sourceApp: secret },
      { ...bundle, document: { ...(bundle.document as object), title: "", [secret]: 1 } },
      { ...bundle, resumeTarget: { blockId: secret } },
    ];
    for (const candidate of candidates) {
      const result = parseBundleText(JSON.stringify(candidate));
      if (result.ok) throw new Error("Expected a rejection.");
      expect(importFileErrorText(result.error)).not.toContain("SECRET");
    }
    expect(describeFieldPath(["document", secret, 3, -1])).toBe("document.…[3][…]");
    expect(describeFieldPath([])).toBe("the file");
  });

  it("gives each error a message that says nothing changed", () => {
    const errors: ImportFileError[] = [
      { kind: "too_large", bytes: 6 * 1024 * 1024 },
      { kind: "unreadable" },
      { kind: "not_json" },
      { kind: "unsupported_version", schemaVersion: 3 },
      { kind: "invalid", location: "document.blocks[0].text" },
      { kind: "broken_reference", location: "bookmarks[0].blockId" },
    ];
    for (const error of errors) expect(importFileErrorText(error)).toContain("Nothing was imported and your saved documents are unchanged.");
    expect(importFileErrorText({ kind: "unsupported_version", schemaVersion: 3 })).toContain("made by a newer version");
    expect(importFileErrorText({ kind: "too_large", bytes: 6 * 1024 * 1024 })).toContain("up to 5 MB");
  });
});

const reversed = (bundle: TransferBundleV1): TransferBundleV1 => ({ ...bundle, document: { ...bundle.document, blocks: [...bundle.document.blocks].reverse() } });

describe("chronological order", () => {
  it("sorts a single-time-base Captions document by start then end, keeping IDs", () => {
    const sorted = inChronologicalOrder(reversed(captionsBundle()));
    expect(sorted.document.blocks.map((block) => block.id)).toEqual(CAPTION_BLOCKS.map((block) => block.id));
    // Already chronological: the same object is returned.
    const bundle = captionsBundle();
    expect(inChronologicalOrder(bundle)).toBe(bundle);
  });

  it("keeps the exported order when capture and video times are mixed, and for Reader bundles", () => {
    const mixed: DocumentBlock[] = CAPTION_BLOCKS.map((block, index) =>
      index === 3 ? { ...block, source: { ...block.source, sourceType: "media", startSeconds: 1, endSeconds: 4 } } : block,
    );
    const bundle = captionsBundle(captionsDocument({ blocks: mixed }));
    expect(inChronologicalOrder(bundle)).toBe(bundle);
    const fromReader: TransferBundleV1 = { ...reversed(captionsBundle()), sourceApp: "reader" };
    expect(inChronologicalOrder(fromReader)).toBe(fromReader);
  });

  it("orders any permutation of timed transcript blocks by start, then end, then exported position", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(30), fc.nat(5)), { minLength: 1, maxLength: 12 }), (ranges) => {
        const blocks: DocumentBlock[] = ranges.map(([start, length], index) => ({
          id: `s1:caption:${index}`,
          kind: "caption",
          text: `Caption ${index}`,
          source: { sourceUrl: "http://127.0.0.1:5173/", sourceType: "transcript", startSeconds: start, endSeconds: start + length },
        }));
        const result = inChronologicalOrder(captionsBundle(captionsDocument({ blocks }), false)).document.blocks;
        expect(new Set(result.map((block) => block.id))).toEqual(new Set(blocks.map((block) => block.id)));
        for (let index = 1; index < result.length; index += 1) {
          const a = result[index - 1]!;
          const b = result[index]!;
          const key = (block: DocumentBlock) => [block.source.startSeconds!, block.source.endSeconds!, Number(block.id.split(":")[2])] as const;
          const [as, ae, ai] = key(a);
          const [bs, be, bi] = key(b);
          expect(as < bs || (as === bs && (ae < be || (ae === be && ai < bi)))).toBe(true);
        }
      }),
    );
  });
});

describe("library import (R-8)", () => {
  it("stores the document, bookmarks and resume target in Reader's database without applying bundle preferences", async () => {
    const storage = testStorage();
    const library = testLibrary(storage);
    const saved = await storage.preferences.save({ fontScale: 1.25, lineHeight: 1.6, theme: "high-contrast", reduceMotion: false });
    expect(saved.ok).toBe(true);
    const result = await library.importBundle(captionsBundle());
    expect(result).toMatchObject({ ok: true, value: { bookmarkCount: 1, preferencesImported: false, resumeTarget: { blockId: "s1:caption:seg-3" } } });
    expect(await storage.preferences.get()).toEqual({ ok: true, value: { fontScale: 1.25, lineHeight: 1.6, theme: "high-contrast", reduceMotion: false } });
    const reopened = testLibrary(testStorage());
    expect(await reopened.getResumeTarget(CAPTIONS_DOCUMENT_ID)).toEqual({ ok: true, value: { blockId: "s1:caption:seg-3" } });
    expect(await reopened.getDocument(CAPTIONS_DOCUMENT_ID)).toEqual({ ok: true, value: captionsDocument() });
  });
});
