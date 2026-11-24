// A Captions-shaped transfer bundle built by hand with core `createTransferBundle`, matching what
// Captions `toAccessibleDocument` writes (Captions Tasks 8, 11, 12): document ID
// `captions-session:<sessionId>`, caption IDs `<sessionId>:caption:<segmentId>`, gap IDs
// `<sessionId>:gap:<start>-<end>` with readable gap text, `transcript` blocks with capture times,
// blocks sorted by capture start. Reader never imports Captions code.
import { createTransferBundle, serializeTransferBundle, type AccessibleDocument, type DocumentBlock, type TransferBundleV1 } from "@accessibility/core";

export const CAPTIONS_DOCUMENT_ID = "captions-session:s1";
const SOURCE_URL = "http://127.0.0.1:5173/";

function transcript(startSeconds: number, endSeconds: number) {
  return { sourceUrl: SOURCE_URL, sourceType: "transcript" as const, startSeconds, endSeconds };
}

export const CAPTION_BLOCKS: readonly DocumentBlock[] = [
  { id: "s1:caption:seg-1", kind: "caption", text: "Welcome to the lesson on plants.", source: transcript(0.5, 2.4) },
  { id: "s1:gap:3-7", kind: "gap", text: "Audio unavailable from 0:03 to 0:07", source: transcript(3, 7) },
  { id: "s1:caption:seg-2", kind: "caption", text: "Plants turn light into chemical energy.", source: transcript(7.2, 9.8) },
  { id: "s1:caption:seg-3", kind: "caption", text: "Chlorophyll absorbs red and blue light.", source: transcript(12, 15.5) },
];

export function captionsDocument(overrides: Partial<AccessibleDocument> = {}): AccessibleDocument {
  return {
    schemaVersion: 1,
    id: CAPTIONS_DOCUMENT_ID,
    title: "Captions — Demo lesson — 2026-11-24 09:00 UTC",
    createdAt: "2026-11-24T09:00:00.000Z",
    updatedAt: "2026-11-24T09:20:00.000Z",
    blocks: CAPTION_BLOCKS,
    ...overrides,
  };
}

/** Preferences a Captions user exported; Reader must not apply them. */
export const CAPTIONS_PREFERENCES = { fontScale: 2.5, lineHeight: 2.2, theme: "dark", reduceMotion: true } as const;

/** `references: false` leaves out the bookmark and resume target, for documents with other blocks. */
export function captionsBundle(document: AccessibleDocument = captionsDocument(), references = true): TransferBundleV1 {
  const result = createTransferBundle({
    exportedAt: "2026-11-24T09:21:00.000Z",
    sourceApp: "captions",
    document,
    bookmarks: !references ? [] : [{ id: "captions-bookmark-1", documentId: document.id, blockId: "s1:caption:seg-2", createdAt: "2026-11-24T09:10:00.000Z", label: "Energy" }],
    preferences: CAPTIONS_PREFERENCES,
    ...(references ? { resumeTarget: { blockId: "s1:caption:seg-3" } } : {}),
  });
  if (!result.ok) throw new Error(`Fixture bundle is invalid: ${result.error.message}`);
  return result.value;
}

export function bundleJson(bundle: TransferBundleV1 = captionsBundle()): string {
  const json = serializeTransferBundle(bundle);
  if (!json.ok) throw new Error(`Fixture bundle cannot be serialized: ${json.error.message}`);
  return json.value;
}
