# Shared Foundation Design

## Overview

The shared foundation is a set of framework-independent TypeScript packages. `packages/core` owns domain schemas and pure operations. `packages/browser` implements browser persistence and source navigation contracts. `packages/ui` owns reusable accessible presentation primitives and design tokens.

## Module structure

```text
packages/core/src/
  documents/
    document.ts
    document.schema.ts
    document.errors.ts
  bookmarks/
    bookmark.ts
    bookmark.schema.ts
  preferences/
    preferences.ts
    preferences.schema.ts
  search/
    search-document.ts
  transfer/
    transfer.schema.ts
    export-document.ts
    import-document.ts
  index.ts

packages/browser/src/
  storage/
    dexie-document-repository.ts
    dexie-bookmark-repository.ts
    dexie-preference-repository.ts
    database.ts
  navigation/
    source-navigator.ts
  index.ts

packages/ui/src/
  primitives/
  tokens/
  index.ts
```

## Domain model

```ts
interface AccessibleDocument {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly blocks: readonly DocumentBlock[];
}

interface DocumentBlock {
  readonly id: string;
  readonly kind: "heading" | "paragraph" | "list-item" | "quote" | "caption" | "gap";
  readonly text: string;
  readonly source: SourceReference;
}

interface SourceReference {
  readonly sourceUrl: string;
  readonly sourceType: "web-page" | "media" | "transcript";
  readonly startSeconds?: number;
  readonly endSeconds?: number;
}
```

Use ISO-8601 UTC strings at serialization boundaries. Accept a `Clock` dependency in operations that create values so tests remain deterministic. Generate identifiers through an injected `IdGenerator`.

`kind: "gap"` is an additive schema-v1 kind that records known missing source content, such as caption audio dropped by Captions (C-5, C-7, C-8). Its `text` is a human-readable description and its source must carry a positive time range. Consumers that do not special-case it can still render its text, so the distinction between captured and missing content survives export and Reader import.

Document invariants enforced by `documents/document.schema.ts`:

- block IDs and the document ID are non-blank and block IDs are unique within a document;
- block text and title are non-empty after NFKC normalization, whitespace collapsing and trimming (stored text is not rewritten);
- `startSeconds` and `endSeconds` are finite, non-negative, present together or not at all, and `startSeconds <= endSeconds`;
- `sourceUrl` is an absolute `http` or `https` URL;
- timestamps are ISO-8601 UTC with the `Z` designator;
- unknown fields are rejected.

Creation operations are `createDocument` and `updateDocument`. `updateDocument` keeps the document ID and `createdAt`, sets `updatedAt` from the clock, keeps explicit draft IDs and otherwise reuses the ID of the first unclaimed existing block with the same kind, normalized text and source reference. All other blocks receive generated IDs.

## Validation

Zod schemas are the runtime source of truth at boundaries. Derive TypeScript types from schemas where doing so keeps the public model readable. Validation functions accept `unknown` and return a discriminated result or throw a typed domain error according to the calling layer's convention. Do not mix both conventions inside one module.

## Persistence

Each application constructs a Dexie database with its own name and the following version-1 tables:

- `documents`: primary key `id`, indexes `updatedAt` and `title`;
- `bookmarks`: primary key `id`, compound lookup `[documentId+blockId]`;
- `preferences`: primary key `profileId` with one `default` record;
- `metadata`: migration and import bookkeeping.

Repositories expose domain values and typed errors. Import uses one Dexie transaction spanning all affected tables. Validate the full payload and reference integrity before starting the transaction.

## Search

MVP search is an in-memory pure function over one document. Normalize both query and text with Unicode NFKC and locale-independent lowercasing. Return block ID, block index, match ranges and a bounded text excerpt. Preserve document order.

## Portable transfer format

```ts
interface TransferBundleV1 {
  readonly format: "kiroween-accessibility-bundle";
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly sourceApp: "reader" | "captions";
  readonly document: AccessibleDocument;
  readonly bookmarks: readonly Bookmark[];
  readonly preferences?: AccessibilityPreferences;
}
```

Export serializes a newly constructed allowlisted object. Never serialize an IndexedDB record wholesale. Import checks bundle schema, unique block IDs, bookmark references and time-range validity.

## Errors

Expose a discriminated error union:

- `ValidationError`
- `UnsupportedSchemaError`
- `ReferenceIntegrityError`
- `PersistenceError`
- `StorageQuotaError`

Each error contains a stable code and safe message. Adapters may attach a non-serialized cause for local diagnostics.

## Testing strategy

- Unit tests for normalization, search ordering and reference validation.
- Property-based tests for transfer round trips, duplicate IDs, arbitrary Unicode queries and bookmark stability.
- Repository integration tests in fake IndexedDB for transaction rollback and application isolation.
- Contract tests shared by both application repository factories.
