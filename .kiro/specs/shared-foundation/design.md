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
    schemas.ts
    transfer-bundle.ts
    types.ts
  index.ts

packages/browser/src/
  storage/
    application-storage.ts
    database.ts
    dexie-document-repository.ts
    dexie-bookmark-repository.ts
    dexie-preference-repository.ts
    dexie-bundle-importer.ts
    storage.errors.ts
  index.ts

packages/ui/src/
  primitives/
    fields.tsx
    messages.tsx
    primitives.css
  tokens/
    tokens.css
    preferences-style.ts
  index.ts
```

`packages/browser/src/navigation/source-navigator.ts` is not part of the foundation build: no SF requirement needs it, and the verified media adapter belongs to Captions Task 12 (controlled media time mapping).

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
  readonly level?: 1 | 2 | 3 | 4 | 5 | 6; // heading blocks only
  readonly links?: readonly { readonly text: string; readonly href: string }[]; // not on gap blocks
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

`level` and `links` are optional, additive schema-v1 fields added for Reader extraction (Reader Task 3, R-1, R-3, R-4). `level` keeps the source heading hierarchy for the table of contents and is allowed only on `heading` blocks. `links` keeps meaningful source hyperlinks as plain data: each link has non-blank visible text (at most 1000 characters, also present in the block text) and an absolute `http`/`https` `href` (at most 2048 characters), with at most 100 links per block; gap blocks have none. Documents without these fields are unchanged, and consumers that ignore them still render plain text. `updateDocument` treats a different level or link list as a changed block.

Document invariants enforced by `documents/document.schema.ts`:

- block IDs and the document ID are non-blank and block IDs are unique within a document;
- block text and title are non-empty after NFKC normalization, whitespace collapsing and trimming (stored text is not rewritten);
- `startSeconds` and `endSeconds` are finite, non-negative, present together or not at all, and `startSeconds <= endSeconds`;
- `sourceUrl` is an absolute `http` or `https` URL;
- timestamps are ISO-8601 UTC with the `Z` designator;
- unknown fields are rejected.

Creation operations are `createDocument` and `updateDocument`. `updateDocument` keeps the document ID and `createdAt`, sets `updatedAt` from the clock, keeps explicit draft IDs and otherwise reuses the ID of the first unclaimed existing block with the same kind, normalized text and source reference. All other blocks receive generated IDs. Known limitation: when two blocks have identical content and the earlier one is removed, a draft without an ID takes the removed block's ID, so a bookmark on the later block moves or is lost. Callers that need stable bookmarks on repeated text (Captions segments) must supply explicit block IDs.

### Bookmarks

```ts
interface Bookmark {
  readonly id: string;
  readonly documentId: string;
  readonly blockId: string;
  readonly createdAt: string; // ISO-8601 UTC
  readonly label?: string;
}
```

`bookmarks/bookmark.schema.ts` requires non-blank IDs, a `Z` UTC `createdAt`, rejects unknown fields and accepts a label only when it is already trimmed, non-blank and at most 200 code points. `createBookmark` trims the user label, takes its ID and time from the injected `IdGenerator` and `Clock`, and rejects a block that is not in the given document. `resolveBookmark(document, bookmark)` looks up the block by `documentId` and `blockId` only, so inserting or removing other blocks cannot change the result. A missing document or block is a `ReferenceIntegrityError` with path `["documentId"]` or `["blockId"]`; `validateBookmarkReferences` prefixes that path (for example `["bookmarks", 2, "blockId"]` in a bundle). Captions bookmarks only finalized transcript blocks; interim caption text is never a document block and cannot be bookmarked.

### Accessibility preferences

Schema-v1 profile in `preferences/preferences.schema.ts` (unknown fields rejected):

| Field | Type | Allowed | Default |
| --- | --- | --- | --- |
| `fontScale` | number | finite, 0.8–3 inclusive | 1 |
| `lineHeight` | unitless number | finite, 1–3 inclusive | 1.5 (WCAG 2.2 SC 1.4.12) |
| `theme` | enum | `light`, `dark`, `high-contrast` | `light` |
| `reduceMotion` | boolean | `true`, `false` | `false` |

`reduceMotion` is an explicit opt-in; applications reduce motion when it is `true` or when the system reports `prefers-reduced-motion: reduce`. `updatePreferences(current, patch)` validates the patch and the merged profile and returns a `ValidationError` naming the offending field without changing `current`. App-specific settings such as Reader content width or Captions colours are not part of the shared v1 profile. `packages/ui` re-exports the core type instead of defining its own.

## Validation

Zod schemas are the runtime source of truth at boundaries. Derive TypeScript types from schemas where doing so keeps the public model readable. Validation functions accept `unknown` and return a discriminated result or throw a typed domain error according to the calling layer's convention. Do not mix both conventions inside one module.

## Persistence

Each application constructs a Dexie database with its own name and the following version-1 tables:

- `documents`: primary key `id`, indexes `updatedAt` and `title`;
- `bookmarks`: primary key `id`, index `documentId`, compound lookup `[documentId+blockId]`;
- `preferences`: primary key `profileId` with one `default` record;
- `metadata`: migration and import bookkeeping.

Repositories expose domain values and typed errors. Import uses one Dexie transaction spanning all affected tables. Validate the full payload and reference integrity before starting the transaction.

Implementation (`packages/browser/src/storage/`): `createApplicationDatabase(name)` accepts only `kiroween-reader` or `kiroween-captions` and throws a `TypeError` otherwise. `createApplicationStorage(name)` composes the document, bookmark and preference repositories and `importBundle` (`dexie-bundle-importer.ts`). Every method returns a `Result` whose error is a core `DomainError`, a `PersistenceError` or a `StorageQuotaError` (`QuotaExceededError`, including one wrapped by Dexie). The thrown cause is attached as a non-enumerable property, so it never serializes. Records are rebuilt from allowlisted fields on write and validated with the core validators on read. A damaged record is returned as an error, not skipped.

- Documents: `put`, `get`, `list` (`updatedAt` descending) and `remove`, which deletes the document's bookmarks in the same transaction. When `put` saves a version that no longer contains a bookmarked block, it deletes those bookmarks in the same transaction and returns their IDs in `removedBookmarkIds`, so the caller can report the loss.
- Bookmarks: `put` checks the stored document and block inside the write transaction. `listByDocument` and `listByBlock` order results by `createdAt`, then `id`. `remove` deletes by ID.
- Preferences: `get` returns the core defaults when nothing is saved. `save` and `update` are validated, and an invalid change leaves the saved profile unchanged.
- Import: the bundle is validated again with `validateTransferBundle`. Inside one transaction over all four tables, the importer rejects a bookmark ID already used by another document's bookmark (`ValidationError` at `["bookmarks", i, "id"]`) before its first write. It then writes the document, removes local bookmarks the imported version cannot resolve, writes the bundle bookmarks and optional preferences (skipped when the caller passes `{ applyPreferences: false }`, as Reader does), records the resume target as a `resume-target:<documentId>` metadata entry (deleted when the bundle has none) and a `last-import` metadata entry, both containing only IDs and timestamps. `getResumeTarget(documentId)` returns the recorded target while its block is still in the stored document; document `remove` deletes the record in the same transaction (Reader Task 8).

## Search

MVP search is an in-memory pure function over one document. Normalize both query and text with Unicode NFKC and locale-independent lowercasing. Return block ID, block index, match ranges and a bounded text excerpt. Preserve document order.
`search/search-document.ts` exports `searchDocument(document, query, { includeGaps?, limit? })` and `normalizeSearchText`:
- Comparison form: each grapheme (`Intl.Segmenter`, locale `und`) becomes `NFKC → toUpperCase → toLowerCase → NFKC`, which also folds `ß` to `ss` and final sigma to `σ`; whitespace runs collapse to one space and edge whitespace is dropped, as in `normalizeText`. No locale-specific rules (Turkish `İ` folds to `i̇`) and no accent-insensitive matching.
- A query empty in that form returns `{ query: "", hits: [], truncated: false }` without reading `document.blocks`.
- Occurrences are found left to right without overlap (`"aaa"`/`"aa"` gives one match). Ranges are half-open UTF-16 offsets into the original block text. Each occurrence maps to the smallest run of whole original graphemes that contains it. When a grapheme folds to several characters and the query covers only part of it (`"f"` in `"ﬁ"`), the whole grapheme is highlighted and overlapping expanded ranges merge; otherwise the range's comparison form equals the query.
- Each hit carries `blockId`, `blockIndex`, `kind`, sorted ranges, `timeRange` when the source has one, and an excerpt of at most `SEARCH_EXCERPT_MAX_LENGTH` (160) UTF-16 code units of original text centred on the first match. The excerpt is snapped inward to grapheme boundaries (or a code point boundary for a single over-long grapheme), edge-trimmed, and reports `truncatedStart`/`truncatedEnd` so views add the ellipsis, plus highlights relative to the excerpt.
- Gap blocks describe missing audio rather than captured text and are excluded unless `includeGaps` is true. `limit` must be a positive integer (otherwise `RangeError`); `truncated` is true when another matching block exists beyond it.

## Portable transfer format

```ts
interface TransferBundleV1 {
  readonly format: "kiroween-accessibility-bundle";
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly sourceApp: AppId; // "reader" | "captions", from the application registry
  readonly document: AccessibleDocument;
  readonly bookmarks: readonly Bookmark[];
  readonly preferences?: AccessibilityPreferences;
  readonly resumeTarget?: { readonly blockId: string }; // must reference an included block (SF-10)
}
```

Application registry (2026-12-04): `packages/core/src/apps/apps.ts` holds `APP_IDS = ["reader", "captions"]`, `AppId` and `APP_DISPLAY_NAMES`. The bundle schema uses `z.enum(APP_IDS)`, `@accessibility/browser` derives `applicationDatabaseNames` (`kiroween-<id>`) and the `createApplicationDatabase` allowlist and error text from it, and Reader's import messages use the display names. Behaviour and stored names are unchanged; adding an app means adding one registry entry (docs/skeleton.md "Adding a third app").

Export serializes a newly constructed allowlisted object. Never serialize an IndexedDB record wholesale. Import checks bundle schema, unique block IDs, bookmark references, resume-target reference and time-range validity. The importer returns the validated `resumeTarget` without changing the document; Reader derives the block's time range from the document.

## Errors

Expose a discriminated error union:

- `ValidationError`
- `UnsupportedSchemaError`
- `ReferenceIntegrityError`
- `PersistenceError`
- `StorageQuotaError`

Each error contains a stable code and safe message. Adapters may attach a non-serialized cause for local diagnostics. Schema issues become errors through `issueToValidationError` in `documents/document.errors.ts`; an unknown-field issue uses a fixed message because the schema library's message quotes the payload-controlled key name.
## Accepted design deviations
Each was accepted in the task noted and is reflected in the sections above.
- Additive block kind `gap` with a required positive time range (Task 2), for Captions C-5, C-7 and C-8.
- Timestamps are UTC with the `Z` designator only, and source URLs are `http`/`https` only (Task 2; Task 5 had accepted any offset and any scheme).
- `fontScale` range widened from 0.8–2 to 0.8–3 for low-vision large text (Task 3); the preference field is `reduceMotion`.
- `updateDocument` reuses IDs by content for drafts without an ID; see the known limitation under Domain model (Tasks 2–3).
- `createApplicationDatabase` accepts only `kiroween-reader` and `kiroween-captions` (Task 6).
- Document `put` and import delete local bookmarks the new version cannot resolve and return their IDs as `removedBookmarkIds` (Task 6); `bookmarks` has an extra `documentId` index.
- Import overwrites the default preference profile when the bundle carries one (Task 6), unless the caller passes `applyPreferences: false` (Reader Task 8).
- `packages/ui` display styling clamps out-of-range preference numbers; persistence still rejects them (Task 7).
- Unknown-field validation messages are fixed text (Task 8).
- `navigation/source-navigator.ts` is deferred to Captions Task 12 (Task 8).

## Testing strategy

- Unit tests for normalization, search ordering and reference validation.
- Property-based tests for transfer round trips, duplicate IDs, arbitrary Unicode queries and bookmark stability.
- Repository integration tests in fake IndexedDB for transaction rollback and application isolation.
- Contract tests shared by both application repository factories.
