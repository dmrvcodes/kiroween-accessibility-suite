// Shared fixtures for the storage tests. Not exported from the package index.
import type { AccessibilityPreferences, AccessibleDocument, Bookmark, TransferBundleV1 } from "@accessibility/core";
import type { ApplicationStorage } from "./application-storage";
import type { RepositoryResult } from "./storage.errors";

export const T0 = "2026-11-23T10:00:00.000Z";
export const T1 = "2026-11-23T11:00:00.000Z";
export const T2 = "2026-11-23T12:00:00.000Z";

export function documentFixture(overrides: Partial<AccessibleDocument> = {}): AccessibleDocument {
  return {
    schemaVersion: 1,
    id: "document-1",
    title: "Lecture transcript",
    createdAt: T0,
    updatedAt: T0,
    blocks: [
      {
        id: "block-1",
        kind: "heading",
        text: "Photosynthesis",
        source: { sourceUrl: "https://example.test/lesson", sourceType: "web-page" },
      },
      {
        id: "block-2",
        kind: "caption",
        text: "Light energy becomes chemical energy.",
        source: { sourceUrl: "https://example.test/lesson", sourceType: "media", startSeconds: 3, endSeconds: 5.5 },
      },
    ],
    ...overrides,
  };
}

export function bookmarkFixture(overrides: Partial<Bookmark> = {}): Bookmark {
  return { id: "bookmark-1", documentId: "document-1", blockId: "block-2", createdAt: T1, ...overrides };
}

export const largeTextPreferences: AccessibilityPreferences = {
  fontScale: 2,
  lineHeight: 2,
  theme: "high-contrast",
  reduceMotion: true,
};

export function bundleFixture(overrides: Partial<TransferBundleV1> = {}): TransferBundleV1 {
  return {
    format: "kiroween-accessibility-bundle",
    schemaVersion: 1,
    exportedAt: T2,
    sourceApp: "captions",
    document: documentFixture(),
    bookmarks: [bookmarkFixture()],
    ...overrides,
  };
}

/** Returns the value of a successful result or fails the test with the error. */
export function unwrap<T>(result: RepositoryResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.kind}: ${result.error.message}`);
  }
  return result.value;
}

/** Everything a user could read back from one application's storage. */
export async function readableState(storage: ApplicationStorage) {
  const documents = unwrap(await storage.documents.list());
  const bookmarks = await Promise.all(documents.map(async (document) => unwrap(await storage.bookmarks.listByDocument(document.id))));
  return {
    documents,
    bookmarks,
    preferences: unwrap(await storage.preferences.get()),
    metadata: await storage.database.metadata.toArray(),
  };
}
