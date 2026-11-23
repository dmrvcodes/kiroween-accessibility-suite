# Shared Foundation Tasks

- [x] 1. Establish workspace quality baseline
  - Add root and package TypeScript project references or an equivalent workspace type-check strategy.
  - Configure Vitest and fake IndexedDB for package tests.
  - Ensure `pnpm typecheck` and `pnpm test` succeed from a clean checkout.
  - _Requirements: SF-2, SF-8_

- [x] 2. Implement versioned document schemas
  - Add Zod schemas and exported types for documents, blocks and source references.
  - Validate unique block IDs, non-empty normalized text and valid media ranges.
  - Add injected clock and ID generator contracts for creation operations.
  - _Requirements: SF-1, SF-2_

- [x] 3. Implement bookmarks and preferences
  - Add schemas and domain operations for bookmarks and accessibility preferences.
  - Validate bookmark reference integrity and preference ranges.
  - _Requirements: SF-4, SF-7_

- [x] 4. Implement deterministic document search
  - Normalize query and document text.
  - Return ordered results with stable block references and bounded excerpts.
  - Add Unicode, empty-query and ordering tests.
  - _Requirements: SF-5_

- [x] 5. Implement portable transfer bundles
  - Add allowlisted export serialization and full import validation.
  - Support an optional resume target only when it references an included block.
  - Reject unsupported versions, duplicate block IDs, invalid bookmark references and invalid resume targets.
  - Add property-based round-trip tests over generated valid documents.
  - _Requirements: SF-2, SF-4, SF-6, SF-9, SF-10_

- [x] 6. Implement isolated IndexedDB repositories
  - Create a database factory that requires an application-specific database name.
  - Implement document, bookmark and preference repositories.
  - Commit imports atomically and test rollback on a failed write.
  - Verify Reader and Captions factories cannot observe one another's records.
  - _Requirements: SF-3, SF-6, SF-8_

- [x] 7. Add shared accessible UI foundations
  - Define typography, spacing, contrast, focus and reduced-motion tokens.
  - Implement the minimum reusable status, error and field components required by both apps.
  - Keep components compatible with 400% zoom and screen-reader status announcements.
  - _Requirements: SF-7_

- [x] 8. Complete foundation verification
  - Run type checks, unit tests and property-based tests.
  - Map passing checks to every shared-foundation requirement.
  - Record any accepted design deviation below before marking this task complete.
  - _Requirements: SF-1, SF-2, SF-3, SF-4, SF-5, SF-6, SF-7, SF-8, SF-9, SF-10_

## Implementation notes

Add dated notes here when evidence changes the design or task order.

### 2026-11-19 — Task 5 complete

- `@accessibility/core` now provides strict Zod schemas and allowlisted export/import functions for schema-v1 bundles. The exporter reconstructs every serializable object rather than spreading domain records, so browser-only metadata, raw audio, credentials and unknown fields cannot enter an export accidentally.
- Import validates JSON, schema versions, duplicate block IDs, finite ordered media ranges, bookmark references and `resumeTarget.blockId` before it exposes a bundle to any persistence adapter. Errors are safe, typed domain values with a field path; unsupported schema versions have a distinct error type.
- A `resumeTarget` is intentionally portable: it contains only an included block ID. Reader can derive the optional media range from that document block after a valid import. Reader UI behavior and the future atomic IndexedDB write remain Tasks 6 and Reader 8.
- Evidence: `pnpm typecheck`, `pnpm test` (core: 4 tests including 100 property-based round trips; Captions: 51 tests), `pnpm build`, and `git diff --check` passed. No import write occurs in this pure core slice, so Task 6 still owns transaction/rollback verification.

### 2026-11-23 — Task 1 complete

- Strategy: per-project `tsc --noEmit` run by root `pnpm typecheck` (`pnpm -r typecheck`, without `--if-present`, so a project that lacks the script fails the gate). TypeScript project references were not added: packages export `.ts` source, so each project already checks the shared sources it imports, and references would require emitting declarations for no current benefit. Documented in the root README.
- Clean checkout: Reader and Captions `typecheck` now run `wxt prepare && tsc --noEmit`, so the gitignored `.wxt/tsconfig.json` is regenerated even when install scripts were skipped or `.wxt` was deleted.
- Tests: every project that holds or will hold tests has a Vitest `test` script (`--passWithNoTests` only for Reader, speech gateway and UI, which have no tests yet). `packages/browser` gains `fake-indexeddb` and `vitest` dev dependencies and a `vitest.config.ts` that loads `fake-indexeddb/auto`; `src/storage/indexeddb-environment.test.ts` proves IndexedDB is available and that two differently named databases do not see each other's records (SF-8 groundwork for Task 6). Dexie is deferred to Task 6.
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 4, browser 2, Captions 109 tests), `pnpm build` 0, `git diff --check` 0. Clean clone in `/tmp` with the change applied: `pnpm install --frozen-lockfile` 0, then `.wxt` deleted, `pnpm typecheck` 0 and `pnpm test` 0 with the same counts.

### 2026-11-23 — Task 2 complete

- Canonical document, block and source-reference schemas, types and errors now live in `packages/core/src/documents/{document.ts,document.schema.ts,document.errors.ts}`. Transfer bundles import them (`transfer/schemas.ts`, `transfer/types.ts` re-exports, `copyDocument` replaces the two hand-written document copies in `transfer-bundle.ts`), so there is one source of truth. Bookmark, preference and resume-target schemas stay in `transfer/schemas.ts` until Task 3.
- `validateDocument(unknown)` returns a discriminated result (`ValidationError` with safe field path, or `UnsupportedSchemaError`); the module never throws. Rules: non-blank IDs, unique block IDs, text/title non-empty after NFKC + whitespace collapse + trim (stored text is not rewritten), finite non-negative ranges with both bounds or none and `start <= end`, http(s)-only source URLs, `Z` UTC timestamps, unknown fields rejected.
- Design deviation, documented in design.md: added the additive block kind `gap` (positive time range required) because Captions C-5/C-7/C-8 require explicit gaps in the shared document and export. Existing v1 documents remain valid. Tightened two Task 5 rules: timestamps were accepted with any offset and are now UTC-only, and source URLs were any scheme and are now http(s)-only. No persisted data predates this.
- `Clock { now(): Date }` and `IdGenerator { next(): string }` ports drive `createDocument` and `updateDocument`. `updateDocument` keeps the document ID and `createdAt`, and keeps explicit draft IDs. A draft without an ID reuses the first unclaimed existing block ID with identical kind, normalized text and source. `packages/core/tsconfig.json` now uses `lib: ["ES2024"]`, so DOM globals fail type checking in core.
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 20 tests: 4 transfer + 16 document, including 200-run properties for "created documents validate and round-trip through transfer losslessly" and "updates preserve retained unchanged block IDs"; browser 2; Captions 109), `pnpm build` 0, `git diff --check` 0.

### 2026-11-23 — Task 3 complete

- Bookmark and preference schemas moved out of `transfer/schemas.ts` into `packages/core/src/bookmarks/{bookmark.ts,bookmark.schema.ts}` and `packages/core/src/preferences/{preferences.ts,preferences.schema.ts}`. Transfer imports them and uses `copyBookmark`, `copyPreferences` and `validateBookmarkReferences`, so there is one definition of each. The resume-target schema stays in `transfer/schemas.ts` because it is a transfer-only concept.
- Bookmarks: `validateBookmark`, `createBookmark` (injected `Clock`/`IdGenerator`, label trimmed), `resolveBookmark(document, bookmark)` and `validateBookmarkReferences(document, bookmarks, basePath)`. Labels must be trimmed, non-blank and at most 200 code points. A missing document or block is a `ReferenceIntegrityError` with path `["documentId"]` or `["blockId"]`, prefixed by the caller's base path. Transfer's error message for a bookmark on another document changed to "Bookmark references a missing document"; its path is unchanged.
- Preferences: kept the existing field name `reduceMotion` (core, transfer and ui already agreed). Ranges: `fontScale` 0.8–3 (was 0.8–2 in Task 5; widened for low-vision large text, no persisted data predates this), `lineHeight` 1–3. Defaults: 1, 1.5, `light`, `false`. `updatePreferences` validates the patch and merged profile and returns a `ValidationError` naming the field without changing the current profile. Ranges and defaults are documented in design.md.
- `packages/ui` now depends on `@accessibility/core` and re-exports `AccessibilityPreferences` and `Theme` instead of its own copy.
- Known limitation from Task 2: `updateDocument` reuses IDs by content for drafts without an ID, so if two blocks have identical content and the earlier one is removed, a bookmark on the later block loses its ID: the surviving block takes the removed block's ID. The stability property therefore generates unique block texts; Captions avoids this by supplying explicit segment-derived IDs.
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 46 tests in 4 files, including 200-run "bookmark resolution remains stable when unrelated blocks are inserted or removed", 300-run "preference update never yields an invalid profile", and the 100-run transfer round trip now generating labelled bookmarks and preferences; browser 2; Captions 109), `pnpm build` 0, `git diff --check` 0.
### 2026-11-23 — Task 4 complete
- `packages/core/src/search/search-document.ts` adds `searchDocument(document, query, { includeGaps?, limit? })`, `normalizeSearchText` and `SEARCH_EXCERPT_MAX_LENGTH` (160), exported from the core index. Behaviour is documented in design.md "Search".
- Normalization is per grapheme (`NFKC → toUpperCase → toLowerCase → NFKC`, whitespace collapsed like `normalizeText`). Per-grapheme folding keeps an exact map from normalized offsets back to original offsets, so ranges and excerpt highlights index the original block text. Fallback: when the query covers only part of a grapheme that folds to several characters (`"f"` inside `"ﬁ"`), the whole grapheme is the range and overlapping ranges merge. Case folding is locale-independent; Turkish dotted/dotless i and accent-insensitive search are not supported.
- Decisions: gap blocks are excluded by default (`includeGaps: true` opts in, for Captions recovery views); occurrences are non-overlapping left to right; hits include `kind` and the block's `timeRange` when present; `truncated` means another matching block exists beyond `limit`; an invalid `limit` is a programmer error (`RangeError`). The excerpt contains only original text, and the view draws the ellipsis from `truncatedStart`/`truncatedEnd`.
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 66 tests in 5 files, 20 new in `search/search-document.test.ts`, including four 300-run properties: document order and completeness, range search form equals the query, grapheme-aligned containment fallback over arbitrary Unicode, and case/NFC/NFD/NFKD/full-width query variants give identical results; browser 2; Captions 109), `pnpm build` 0, `git diff --check` 0. The empty-query test passes a document whose `blocks` getter throws, which shows that no scan happens.
### 2026-11-23 — Task 6 complete
- `packages/browser/src/storage/` adds `database.ts` (Dexie v1 schema; `createApplicationDatabase` accepts only `kiroween-reader` or `kiroween-captions` and throws `TypeError` for a missing, empty or unknown name), `dexie-document-repository.ts`, `dexie-bookmark-repository.ts`, `dexie-preference-repository.ts`, `dexie-bundle-importer.ts`, `application-storage.ts` (composition root) and `storage.errors.ts` (`PersistenceError`, `StorageQuotaError`, which also catches a `QuotaExceededError` wrapped by Dexie; the cause is non-enumerable). `dexie` `^4.2.0` and `fast-check` (dev) were added to `@accessibility/browser`.
- Every repository method returns a `Result`. Writes rebuild allowlisted records and validate them with the core validators. Reads validate stored records again (SF-2) and report a damaged record as an error instead of skipping it. `DocumentStoragePort` is now an alias of the result-based `DocumentRepository`, because nothing used the old promise-of-value port. Core's unused `DocumentRepository` type in `transfer/types.ts` is unchanged.
- Design additions (recorded in design.md "Persistence"): `bookmarks` also has a `documentId` index. Document `put` and import delete local bookmarks whose block the new version no longer contains and return their IDs (`removedBookmarkIds`), so an unresolvable bookmark is never stored silently. Because of the Task 3 limitation (content-based ID reuse in `updateDocument`), callers that need stable bookmarks on repeated text should supply explicit block IDs. Import rejects a bookmark ID that belongs to another document's bookmark before its first write. Import overwrites the default preference profile when the bundle carries one.
- Evidence (repo root, `date`: Mon Nov 23 18:35 EET 2026): `pnpm typecheck` 0, `pnpm test` 0 (core 66, browser 39 in 4 files, Captions 109), `pnpm build` 0, `git diff --check` 0. Browser tests: the factory rejects bad names; a contract suite runs once per application factory (12 tests × 2); a rollback test makes a Dexie `creating` hook throw on the bookmark write after the document update has run inside the import transaction, and checks that documents, bookmarks, preferences and metadata equal the prior committed state; a quota failure during import is also checked; invalid, unsupported and conflicting bundles write nothing; an isolation test shows Reader and Captions cannot see each other's documents, bookmarks, preferences or imports; a 40-run property checks that applying the same bundle, document, bookmarks and profile twice gives the same readable state as applying them once.
### 2026-11-23 — Task 7 complete
- `packages/ui/src/tokens/tokens.css` (exported as `@accessibility/ui/tokens.css`) defines relative-unit tokens: typography (`--a11y-font-size-sm…2xl` derived from `--a11y-font-scale`, `--a11y-line-height`, font family), spacing `--a11y-space-1…6`, radius, border width, 2.75rem target size, focus ring (0.1875rem outline, 0.125rem offset) and colours for `light` (default on `:root`), `dark` and `high-contrast` through `data-theme`. Derived sizes are redeclared on every `[data-theme]` element so a scale set on a nested container applies there. Motion is removed for `prefers-reduced-motion: reduce` and for `data-reduce-motion="true"`.
- `preferencesToStyle(input: unknown)` validates with core `validatePreferences`. Invalid input never breaks a view: finite out-of-range numbers are clamped to core `preferenceRanges`, other invalid fields use `defaultPreferences`, and the repaired profile is re-validated by core. It returns `style` (`--a11y-font-scale`, `--a11y-line-height`), `attributes` (`data-theme`, `data-reduce-motion`) and the `applied` profile. Persisting a change still goes through core `updatePreferences`, which rejects out-of-range values (SF-7); clamping applies only to display.
- Primitives (`packages/ui/src/primitives`, styles in `@accessibility/ui/primitives.css`): `StatusMessage` (`role="status"`, `aria-live="polite"`, always mounted), `ErrorMessage` (always-mounted `role="alert"` container; the message box appears only with text), and `CheckboxField`, `NumberField`, `SelectField` (native controls; `<label for>` is the accessible name; description then error in `aria-describedby`; `aria-invalid="true"` only with an error; `ref` passes to the native control). Number and select fields exist for Reader's font scale, line height, content width and theme controls (R-3). React is a peer dependency (`^19.3.1`).
- Captions side panel now imports the tokens and primitives and uses `StatusMessage`, `ErrorMessage` and `CheckboxField` in place of its hand-written status paragraph, alert container and consent field. Text, accessible names, control and error IDs, focus-on-error and live-region behaviour are unchanged; the status element changed from `<p>` to `<div>` with the same margin. Its light-theme colours are the previous values. The previous comment claiming 8.6:1 for error text was wrong; the measured value is 7.97:1. Headings and caption-list layout stay app-specific.
- Contrast ratios (WCAG 2.2, computed from tokens.css by `src/tokens/contrast.test.ts`; light / dark / high-contrast): text fg/bg 17.40 / 16.59 / 21.00; muted/bg 8.45 / 9.97 / 16.83; accent text/bg 6.39 / 8.89 / 19.56; button text on accent 6.39 / 7.96 / 19.56; fg on status-bg 15.63 / 12.79 / 21.00; error-fg on error-bg 7.97 / 9.66 / 14.43; error-fg/bg 9.11 / 11.03 / 21.00; muted on disabled-bg 7.48 / 7.64 / 16.83 (text minimum 4.5). Control border/bg 8.45 / 9.97 / 21.00; accent on status-bg 5.74 / 6.85 / 19.56; focus on bg 6.39 / 8.89 / 19.56, on status-bg 5.74 / 6.85 / 19.56, on error-bg 5.58 / 7.79 / 13.44, on disabled-bg 5.65 / 6.81 / 19.56 (UI and focus minimum 3).
- Evidence (repo root, `date`: Mon Nov 23 18:43 EET 2026): `pnpm typecheck` 0, `pnpm test` 0 (core 66, browser 39, ui 16 in 3 files, Captions 109), `pnpm build` 0, `git diff --check` 0. UI tests (jsdom, Testing Library, axe-core): live regions exist before content changes and keep the same node; error association and `aria-invalid` appear only with an error; description precedes error; axe-core reports no WCAG 2.0–2.2 A/AA violations (colour contrast is checked by the token test because jsdom has no layout). Not yet verified: 200%/400% zoom, VoiceOver/NVDA and dark/high-contrast rendering in a real browser; Captions uses only the light theme until it has preference UI.
### 2026-11-23 — Task 8 complete
- Evidence (repo root, `date`: Mon Nov 23 18:47 EET 2026): `pnpm typecheck` 0, `pnpm test` 0 (core 67 in 5 files, browser 39 in 4 files, ui 16 in 3 files, Captions 109 in 13 files; Reader and speech gateway have no tests yet), `pnpm build` 0, `git diff --check` 0.
- Gap found and fixed: a `ValidationError` for an unknown field quoted the payload-controlled key name (Zod's `Unrecognized key: "…"`), which broke the SF-2 "safe message" rule and could copy payload text into diagnostics (SF-9). `issueToValidationError` in `documents/document.errors.ts` now uses a fixed message for that case, and document, bookmark, preference and transfer validation all use it. New test: `transfer/transfer-bundle.test.ts` "reports validation errors with a safe path and message that never echo payload values (SF-2, SF-9)".
- design.md updated: actual module layout, `resumeTarget` in `TransferBundleV1`, the `updateDocument` duplicate-content limitation, the error-message rule and an "Accepted design deviations" list (gap kind; `Z`-only UTC timestamps; http(s)-only URLs; `fontScale` 0.8–3; content-based ID reuse; database-name allowlist; cascade removal of unresolvable bookmarks with `removedBookmarkIds`; import overwrites the default profile; UI display clamping; fixed unknown-field message; `source-navigator.ts` deferred to Captions Task 12).

Traceability (C = covered, P = partially covered, A = assigned to an app task). Files are relative to `packages/`.

| Req | Criterion | Tests | Status |
| --- | --- | --- | --- |
| SF-1 | ID, schema version, title, timestamps, ordered blocks | `core/src/documents/document.test.ts` "assigns injected identifiers, schema version and timestamps", "accepts a valid document…" | C |
| SF-1 | Unchanged finalized block keeps its ID | document.test "preserves IDs of unchanged blocks…", property "updates preserve IDs of retained unchanged blocks…" (unique texts; see duplicate-content limitation) | C |
| SF-1 | Media source URL and optional start/end seconds | document.test "requires finite, non-negative, ordered and complete media ranges", "accepts only http and https source URLs", "requires gap blocks to cover a positive time range" | C |
| SF-2 | Validate full payload from JSON, messaging, IndexedDB, network | JSON: transfer-bundle.test "does not accept malformed JSON…"; IndexedDB: `browser/src/storage/repositories.contract.test.ts` "validates stored records on read" (documents, preferences); unknown fields: document/bookmark/preference tests. Messaging and network boundaries use app schemas: Captions `tests/runtime-messages.test.ts` (Captions Task 2); Reader messaging belongs to Reader Task 3 | C (foundation) / A |
| SF-2 | Typed error with safe path and message | document.test "rejects duplicate block identifiers at the duplicate's path"; transfer-bundle.test "reports validation errors with a safe path and message that never echo payload values" | C |
| SF-3 | Persist document, bookmark, preferences per app database | repositories.contract.test (run for both apps) documents, bookmarks and preferences suites | C |
| SF-3 | Restore most recent value after browser restart | repositories.contract.test "restores the most recently committed document after the database is reopened", "…restores a saved profile after reopening". Simulated by closing and reopening the Dexie database in fake-indexeddb, not a real browser restart; Reader Task 9 browser checks own the real restart | P (fake-indexeddb reopen only) |
| SF-3 | Failed write keeps prior value and returns typed error | `browser/src/storage/dexie-bundle-importer.test.ts` "rolls back every table when a write fails mid-transaction", "maps a quota failure during import…"; contract "maps a quota failure to StorageQuotaError…", "keeps the prior profile when a save or update is invalid" | C |
| SF-4 | Store document ID, block ID, creation time, optional label | `core/src/bookmarks/bookmark.test.ts` "stores document ID, block ID, creation time and a trimmed label"; contract "stores a bookmark only when its document and block exist" | C |
| SF-4 | Bookmark stays resolvable when its block ID is preserved | bookmark.test property "keeps a bookmark resolvable to the same block when unrelated blocks are inserted or removed"; contract "reports and removes bookmarks whose block an update deleted" | C |
| SF-4 | Reject imported bookmark with missing document or block | bookmark.test "reports a missing document or block…", "locates the first invalid bookmark under the caller's base path"; transfer-bundle.test "rejects unsupported schemas… invalid references…"; importer "rejects a bookmark ID that belongs to another document without writing" | C |
| SF-5 | Matches in document order with context | `core/src/search/search-document.test.ts` "returns hits in document order with block references, kind and source time", excerpt tests, property "returns hits in strict document order and finds every matching block" | C |
| SF-5 | Case and Unicode normalization equivalence | search tests "matches regardless of case…", "folds NFKC…", "treats composed and decomposed…", property "returns the same logical matches for queries that differ only by case or Unicode normalization" | C |
| SF-5 | Empty query returns empty without scanning | search test "returns an empty result for an empty or whitespace-only query without reading blocks" | C |
| SF-6 | UTF-8 JSON with version, document, eligible bookmarks, preferences, no credentials or local IDs | transfer-bundle.test "allowlists export data and preserves a valid resume target"; document.test property "created documents always validate and survive a transfer round trip losslessly" (arbitrary Unicode graphemes). The UTF-8 Blob download is app work: Captions Task 13 | C (payload) / A (file) |
| SF-6 | Validate before any local write; commit atomically | importer "rejects an invalid or unsupported payload before any write", "commits the document, bookmarks, preferences and bookkeeping together", "rolls back every table…" | C |
| SF-6 | Unmodified import preserves content, IDs, sources, timestamps | transfer-bundle.test property "round-trips generated valid documents…" (100 runs); document.test round-trip property (200 runs, includes `gap` and blocks without ranges) | C |
| SF-6 | Export with selected block includes resume target | transfer-bundle.test "allowlists export data and preserves a valid resume target" | C |
| SF-6 | Import with resolvable resume target exposes it, document unchanged | importer "commits the document…" (summary returns `resumeTarget`, document equals bundle document); invalid target: transfer-bundle.test path `["resumeTarget","blockId"]` | C |
| SF-6 | Unsupported future schema rejected without changing local data | transfer-bundle.test `UnsupportedSchemaError`; importer "rejects an invalid or unsupported payload before any write"; document.test "…reports unsupported schema versions distinctly" | C |
| SF-7 | Validate and persist changed profile | `core/src/preferences/preferences.test.ts` "applies a partial change and keeps other fields"; contract preferences suite | C |
| SF-7 | Font scale, line height, theme, reduced motion in v1 | preferences.test "accepts the defaults and range boundaries"; `ui/src/tokens/preferences-style.test.ts` "maps a valid profile to token custom properties and data attributes"; `ui/src/tokens/contrast.test.ts` every theme | C |
| SF-7 | Out-of-range rejected, prior profile kept | preferences.test "rejects an out-of-range or unknown change and leaves the prior profile intact", property "never yields an invalid profile…"; contract "keeps the prior profile when a save or update is invalid" | C |
| SF-8 | Independent runtime state and IndexedDB databases | `browser/src/storage/application-isolation.test.ts` both tests; contract "rejects a missing or non-application name"; `indexeddb-environment.test.ts` "isolates records between differently named databases". Runtime state isolation is structural (separate extensions; no cross-app imports) | C (storage) |
| SF-8 | Exchange only through explicit export/import | Core offers only bundle functions and no cross-database API (isolation test "never exposes… imports to the other"). The user-triggered actions are Captions Task 13 and Reader Task 8 | C (contract) / A |
| SF-9 | No secrets, grants, raw audio or hidden page data in exports | transfer-bundle.test "allowlists export data…" (`internalAudioHandle` dropped), "does not accept… unallowlisted transport fields" (`rawAudio`). Hidden page data depends on extraction: Reader Task 3; provisional text and credentials: Captions Task 13 | C (allowlist) / A |
| SF-9 | No full content in diagnostic logs | Foundation packages contain no `console` calls; errors keep `cause` non-enumerable (contract "maps a quota failure… without exposing the cause in JSON"); messages never echo payload values (new test). App logging: Captions Tasks 14–15, Reader Task 9 | C (foundation) / A |
| SF-10 | Captions export of a selected finalized block carries its ID | Core contract: transfer-bundle.test resume-target tests and round-trip property. Captions UI: Captions Task 13 | Core contract covered; Captions export pending Captions Task 13 |
| SF-10 | Reader explicit action to move to block and show time range | Core contract: importer returns `resumeTarget`; the block's range is in the document | Core contract covered; Reader UI pending Reader Task 8 |

| Acceptance property | Test | Status |
| --- | --- | --- |
| Export then import is lossless for valid v1 documents | transfer-bundle.test "round-trips generated valid documents…"; document.test "created documents always validate and survive a transfer round trip losslessly" | C |
| Applying the same accepted value twice gives the same readable state | importer "applying the same accepted value twice yields the same readable state as applying it once" (40 runs) | C |
| Invalid imports never create partial records | importer "rejects an invalid or unsupported payload before any write", "rolls back every table…", "rejects a bookmark ID that belongs to another document without writing" (examples, not a property) | C |
| Bookmark resolution stable under unrelated inserts and removals | bookmark.test property "keeps a bookmark resolvable to the same block…" (200 runs; unique texts because of the duplicate-content limitation) | C |
| Resume target resolves to the same block after export and import | transfer-bundle.test round-trip property (`resumeTarget` on the last block); importer "commits the document…" | C |

- Not verified in the foundation: real browser restart, 200%/400% zoom, VoiceOver/NVDA and representative-user checks. These belong to Reader Task 9 and Captions Task 14.
