# Reader Tasks

- [x] 1. Scaffold the Reader WXT application
  - Add WXT configuration, Manifest V3 entrypoints and an extension-owned Reader page.
  - Configure only `activeTab`, `scripting` and storage-related permissions required by implemented behavior.
  - Prove the toolbar action can open the Reader page with a typed placeholder message.
  - _Requirements: R-1, R-3, R-10_

- [x] 2. Build the controlled demo article
  - Add a semantic article with headings, lists, a quotation, safe links and intentionally distracting surrounding layout.
  - Document redistribution rights for all demo content.
  - Add stable selectors only where browser tests require them; tests should prefer roles and accessible names.
  - _Requirements: R-1, R-3, R-4_

- [x] 3. Implement safe extraction
  - Support selection mode and full-article Readability mode from a cloned DOM.
  - Sanitize extracted content with an explicit allowlist.
  - Map content into validated shared document blocks.
  - Return typed errors for unsupported pages and missing readable content.
  - Add malicious-markup and empty-content tests.
  - _Requirements: R-1, R-2, R-10_

- [x] 4. Implement the focused reading surface
  - Render the document with semantic structure, main landmark, source information and status region.
  - Implement reflow-safe typography and light, dark and high-contrast themes.
  - Add font scale, line height and content-width controls using shared preferences.
  - Verify keyboard operation and 400% zoom on the demo article.
  - _Requirements: R-3, R-6, R-9_

- [x] 5. Implement structured navigation and search
  - Derive a table of contents from heading blocks.
  - Navigate to headings and announce context without trapping focus.
  - Add previous/next block navigation and shared document search.
  - _Requirements: R-4, R-9_

- [ ] 6. Implement text-to-speech
  - Add the speech adapter and lifecycle controller.
  - Implement play, pause, resume, previous, next, speed, voice and stop controls.
  - Highlight the active block without moving focus.
  - Handle unavailable voices, utterance errors, document changes and page close.
  - Add controller transition and stale-callback tests.
  - _Requirements: R-5, R-6, R-9, R-10_

- [ ] 7. Implement Reader persistence and bookmarks
  - Wire Reader-specific IndexedDB repositories.
  - Save, list, reopen and delete documents.
  - Create, open and delete block bookmarks.
  - Restore preferences after extension restart.
  - _Requirements: R-6, R-7_

- [ ] 8. Implement Captions bundle import
  - Add size-limited JSON file selection and shared bundle validation.
  - Persist accepted content atomically and render caption blocks chronologically.
  - Offer the portable resume target as the initial reading position without moving focus unexpectedly.
  - Keep source time ranges discoverable to keyboard and screen-reader users.
  - Verify invalid imports do not alter existing data.
  - _Requirements: R-8, R-9, SF-10_

- [ ] 9. Add Reader browser and accessibility checks
  - Automate the controlled demo acceptance scenario in Playwright.
  - Run axe-core on stable application views.
  - Complete keyboard-only, VoiceOver and NVDA checklists and record results.
  - _Requirements: R-1, R-2, R-3, R-4, R-5, R-6, R-7, R-8, R-9, R-10_

- [ ] 10. Package the Reader judging build
  - Produce an installable Chrome/Edge build from a clean checkout.
  - Add installation, permissions, privacy and known-limitations documentation.
  - Verify the build in a clean browser profile.
  - _Requirements: R-1, R-3, R-9, R-10_

## Implementation notes

Add dated notes here when browser evidence or user testing changes the design.

### Task 1 (Tue Nov 24 08:54 EET 2026)

- Scaffold: `entrypoints/background.ts` (service worker), `entrypoints/reader/{index.html,main.tsx,style.css}` (extension-owned page, built as `reader.html`), `src/protocol/runtime-messages.ts` (Zod schemas, protocol version 1), `src/background/open-requests.ts` (one-shot in-memory open requests, at most 16 pending), `src/reader/open-request.ts` (page handshake and typed failures), `src/reader/reader-app.tsx` (placeholder view), `src/diagnostics.ts`.
- Handshake: the toolbar click registers a request for the clicked tab and opens `reader.html?request=<uuid>` in a new active tab next to it. The page sends `reader.ready`; the service worker replies once with `reader.open {requestId, sourceTabId}` or `reader.open-failed {reason: "unknown_request"}`. Only the request ID is in the URL, so Task 3 can add the extracted document to the reply without changing the transport. Messages are accepted only from Reader's own extension pages. Page failures are typed (`unknown_request`, `no_response`, `unsupported_version`, `invalid_response`) and shown with guidance in the always-mounted alert region.
- Differs from design ("Initial permissions are `activeTab`, `scripting` and `storage`"): the manifest now requests no permissions, because `tabs.create` and runtime messaging need none and the task allows only permissions used by implemented behavior. `activeTab` and `scripting` move to Task 3 (extraction); `storage` is added in Task 4/7 only if preferences use `chrome.storage` (IndexedDB needs no permission). Built manifest: `{"manifest_version":3,"name":"Reader","description":"Focused reading and text-to-speech for web lessons.","version":"0.0.0","action":{"default_title":"Open Reader"},"permissions":[],"background":{"service_worker":"background.js"}}`.
- Page: one `main`, title "No document yet – Reader", focused `h1` "Reader: No document yet", polite `role="status"` ("Opened from tab N."). Reloading the Reader tab shows the `unknown_request` error because requests are one-shot and not persisted (documented in the README).
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 71, speech gateway 102, browser 39, ui 17, Reader 16 in 2 files, Captions 226 in 25 files), `pnpm build` 0, `git diff --check` 0. Reader tests cover schema acceptance and rejection (version mismatch reported separately), one-shot delivery, eviction, a fast-check property that every registered request validates, the page handshake against the real request registry, every failure mapping, and an axe run (WCAG 2.x A/AA and best-practice, contrast excluded in jsdom) on the opened and failed states. Not verified: loading the unpacked build in Chrome/Edge and clicking the toolbar button; that browser check belongs to Reader Task 9.
### Task 2 (Tue Nov 24 09:00 EET 2026)
- `apps/demo/article.html` is a second static Vite input (`build.rolldownOptions.input`), served at `http://127.0.0.1:5173/article.html` and built to `dist/article.html`. It has no script. The video page and its `[data-captions-demo-media]` element are unchanged; both pages link to each other.
- Article: `main > article` "How Live Captions Work" with h1–h3, paragraphs, an ordered and an unordered list, a blockquote with `<cite>` attribution, and https/same-site links. Surroundings: header navigation, a "Sponsored" sidebar with ad-like boxes and related links, a sticky cookie notice and a footer.
- Inert sanitization fixtures for Task 3 sit only in the sidebar, each with a `TEST FIXTURE` comment: `onclick="return false"`, `javascript:void(0)` and a `sandbox=""` `srcdoc` iframe. No `data-*` test selectors were added.
- Rights: all page text was written for the project (MIT), recorded in `apps/demo/CONTENT-RIGHTS.md`.
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 71, demo 4 in 1 file, speech gateway 102, browser 39, ui 17, Reader 16 in 2 files, Captions 226 in 25 files), `pnpm build` 0, `git diff --check` 0. `apps/demo/tests/article.test.ts` (jsdom `DOMParser`) checks the title, single main, heading order, lists, quotation, link schemes and that hostile fixtures stay outside the article. Not verified: viewing the page in Chrome/Edge or running Reader on it (Tasks 3 and 9).
### Task 3 (Tue Nov 24 09:16 EET 2026)
- Permissions: `activeTab` and `scripting` (built manifest `"permissions":["activeTab","scripting"]`, no host permissions, no `content_scripts`). The toolbar click runs `scripting.executeScript({target: {tabId}, files: ["/extract.js"]})`; `entrypoints/extract.ts` is a WXT unlisted script whose return value is the injection result. The service worker (`src/background/extract-tab.ts`) refuses tabs without an http(s) URL, extension-store pages and unknown URLs as `unsupported_page` before injecting; the page also refuses non-HTML documents (PDF viewer). Injection rejection is `injection_failed`; no result within 15 s is `extraction_failed`. The Reader tab then opens with the outcome.
- In the page (`src/extraction/extract-page.ts`): a non-empty selection is copied with `Range.cloneContents()` into an inert document; the article comes from Readability 0.6.0 on `document.cloneNode(true)`. Both go through DOMPurify 3.4.18 with an explicit allowlist (`src/extraction/sanitize-content.ts`: semantic text tags, `href` only, http(s)/relative URLs only, form-control contents and `hidden`/`aria-hidden="true"` content dropped) and the mapper (`src/extraction/map-readable-content.ts`). Readability drops a title-duplicating `h1` and renames other `h1`s to `h2`, so the article title becomes a level-1 heading block; the page's first `h1` is used as the title when Readability's title contains it.
- Differs from design ("DOMPurify sanitizes extracted HTML… The background entrypoint transfers the validated document"): sanitization and mapping both run in the page, so **no HTML crosses any boundary**. The script returns plain-text blocks and link data (`src/extraction/contract.ts`), the service worker validates them with Zod (`src/protocol/extraction-payload.ts`, strict objects, http(s) URLs, size limits) and builds documents with core `createDocument` (block IDs `<documentId>:<n>`, `sourceType: "web-page"`), and the Reader page validates the `reader.open` reply again with core `documentSchema` + `copyDocument`. Reader renders text only.
- Core change (separate commit): optional `level` (1–6, heading blocks only) and `links` (`{text, href}`, http(s), at most 100 per block, not on gaps) on `DocumentBlock`, additive to schema v1; shared-foundation design updated. `level` is needed for the Task 5 table of contents and R-3's heading hierarchy; `links` keeps R-1's source links through persistence and transfer.
- Selection (R-1 "offer"): when both candidates exist the Reader page shows "Choose what to read" with **Use selection** / **Use whole article** buttons; with one candidate it opens directly. A selection without text is ignored (no "empty selection" error, unlike the design's error list), and Reader falls back to the article.
- Errors (`EXTRACTION_ERRORS`): `unsupported_page`, `injection_failed`, `no_readable_content`, `content_too_large` (more than 5,000 blocks, 20,000 characters in a block or 1,000,000 in total; never truncated), `sanitization_failed`, `extraction_failed`, `invalid_payload`. Each has guidance text in the alert region; no empty document is created. Protocol version stays 1 (unreleased), with `content` added to `reader.open`.
- Minimal rendering until Task 4: `h1` "Reader: <title>", document headings shifted one level, consecutive list items grouped, quotes as `blockquote`, links listed per block (`target="_blank" rel="noopener noreferrer"`).
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 74, demo 4, speech gateway 102, browser 39, ui 17, Reader 35 in 4 files, Captions 226 in 25 files), `pnpm build` 0, `git diff --check` 0. Reader tests (jsdom): demo article blocks (6 headings with levels, 8 list items, the quote, 3 http(s) links; ads, `onclick` button, `javascript:` link, iframe, related links, cookie notice and footer excluded); a malicious corpus (script, `onerror` img, SVG `onload`, `javascript:`/obfuscated/`data:`/`vbscript:` hrefs, iframe `srcdoc`, style `url()`/`expression()`, template, noscript and math/style mXSS strings, password/hidden inputs, button, textarea, object/embed, hidden content) in article and selection mode never leaks the marker and yields only plain text and http(s) links; the sanitizer output keeps only `href`; selection mode; empty and form-only pages; oversized block and block count; source DOM and selection unchanged; unsupported URLs and content types; 24 tampered payloads rejected as `invalid_payload`; an end-to-end page → service worker → Reader page handshake with structured cloning; Reader views (document, choice, extraction error) with axe. Added `@types/jsdom` (dev) and pinned `@mozilla/readability` 0.6.0 and `dompurify` 3.4.18.
- Known limitations: Readability removes `<footer>`, so the demo quotation's attribution is dropped; top frame only; tables become one paragraph per row; the extraction script bundles Zod through core imports (158 kB). Not verified: loading the unpacked build in Chrome/Edge and running extraction on the demo page, chrome:// and PDF tabs (Task 9).

### Task 4 (Tue Nov 24 10:08 EET 2026)
- Files: `src/reader/reading-surface.tsx` (document, source information, `documentOutline`), `src/reader/preferences-panel.tsx`, `src/reader/use-reader-preferences.ts`, `src/reader/reader-preferences.ts` (port and store), `src/reader/block-dom.ts`; `reader-app.tsx` now has a skip link, a header (`h1`, status, one alert region, preferences) and `main#reader-main`; `entrypoints/reader/style.css` rewritten in relative units.
- Heading hierarchy: the page `h1` is "Reader: <title>". A leading level-1 heading block equal to the title is that `h1` (it carries the block's element ID) and is not repeated. Other headings keep their level, shifted down one only when another level-1 heading exists, clamped to h2–h6. The demo article renders h2/h3 without skipped levels.
- Lists: the shared model has no ordered flag (Task 3 mapper drops it), so consecutive list items render as one `ul`. No core field was added; numbered source lists appear bulleted (README limitation).
- Block element IDs: `block-` + block ID with every character outside `[A-Za-z0-9-]` written as `_<hex>_` (injective, selector-safe), plus `data-block-id`, for Tasks 5–7.
- Links: real `<a target="_blank" rel="noopener noreferrer">` with a hidden "(source link, opens in a new tab)" label; a new tab because the Reader tab holds the only copy of an unsaved, non-reloadable document. Caption and gap blocks show their source time as text.
- Preferences (R-6): text size 80–300% (core `fontScale` 0.8–3), line spacing 1–3, theme, reduce motion in a native `<details>` disclosure; values validated with core `updatePreferences`, applied on `<html>` via `preferencesToStyle` and saved with the shared Dexie preference repository in `kiroween-reader`. Content width is Reader-only: 30–90 characters (integer, default 70), Zod-validated, stored as `{version:1, contentWidth}` under `kiroween-reader.layout` in the page's `localStorage`, applied as `--reader-content-width` in `ch`. No `storage` permission (manifest unchanged: `activeTab`, `scripting`). Differs from design ("Initial permissions … `storage`"). Task 7 may move content width into IndexedDB if the shared schema gains a place for it. Load/save failures fall back to defaults and are announced in the alert region.
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 74, demo 4, speech gateway 102, browser 39, ui 17, Reader 49 in 5 files, Captions 226), `pnpm build` 0, `git diff --check` 0. Reader tests (jsdom, fake-indexeddb, real store): semantic structure, heading levels and shift, list grouping, unique block IDs, text-not-HTML, safe links, source information, caption/gap time text, the extracted demo article, each control applying CSS variables with focus kept, invalid input errors linked via `aria-describedby`, persistence and restore across a new store, corrupt stored width, axe (contrast excluded) in all three themes with the panel open, a content-width boundary property, and a stylesheet guard against absolute units.
- Reflow check (limited): a static render of the extracted demo article with the built CSS in headless Chrome at 1280 px with `html{zoom:4}` (high-contrast, 200% text, panel open; and light) had `scrollWidth == clientWidth` and no element past the viewport. This is not the extension page itself under browser zoom. Not verified: keyboard-only operation and 400% browser zoom in the loaded extension, VoiceOver/NVDA (Task 9).
### Task 5 (Tue Nov 24 10:21 EET 2026)
- Files: `src/reader/reading-position.ts` (pure, frozen `ReadingPosition {documentId, blockIds, activeBlockId}` with `createReadingPosition`, `canStep`, `stepPosition`, `moveToBlock`, `activeBlockIndex`; for speech in Task 6 and the resume target in Task 8), `src/reader/table-of-contents.tsx` (pure `buildTableOfContents` + `nav` "Table of contents"), `src/reader/block-navigation.tsx`, `src/reader/document-search.tsx`, `src/reader/highlighted-text.tsx`; `block-dom.ts` gains `revealBlock` and `prefersReducedMotion`; `reader-app.tsx` owns position, search and announcements per document ID.
- Layout: between the header and `main`, three landmarks: `nav` "Block navigation", `role="search"` "Search this document" (heading, native `type="search"` input and submit, results) and `nav` "Table of contents" (heading plus nested `ol` of links). The skip link still goes to `main`.
- Table of contents: heading blocks except the title block shown as the page `h1`, at the surface's rendered level (`documentOutline`), each nested under the nearest preceding lower-level entry. Links keep `href="#block-…"` but Reader handles activation (no hash change): position and focus move to the heading and the status region says "Moved to: <heading>".
- Every block element now has `tabindex="-1"` (focus target, never a tab stop) and the active block has `aria-current="true"`, drawn as a bar at its inline start (`box-shadow`, `border` in forced colours) besides colour. The position starts with no active block; "Next block" starts at the first block (the title `h1` when present). Previous/next keep focus on the button, scroll the block into view (`behavior: "auto"` when Reader or the system reduces motion) and announce "Block n of N: <first 80 characters>". At an end the button keeps focus with `aria-disabled="true"`, is described by the visible position text and announces why on activation (native `disabled` would drop focus).
- Search: core `searchDocument` with a 100-hit limit and gaps excluded (core default). An empty query reads no blocks and says "Enter text to search for."; otherwise "N results for “q”." / "No results for “q”." / "More than 100 …" in the polite status region, focus stays in the form. Results are links in document order with `<mark>` excerpts (React text segments from core ranges, ellipses for truncated sides) and the source time for timed blocks. Opening a result moves position and focus to the block and says "Moved to result i of N."; all hit blocks show `<mark>` highlights while the results are shown. Highlights are not drawn inside the page `h1` title (its text is the document title, not the block text).
- Evidence (repo root): `pnpm typecheck` 0, `pnpm test` 0 (core 74, demo 4, speech gateway 102, browser 39, ui 17, Reader 61 in 7 files, Captions 226), `pnpm build` 0, `git diff --check` 0. Reader tests: TOC nesting and a fast-check property (TOC order equals non-title heading order, each entry under its nearest lower-level heading, levels match the surface), position boundaries and unknown blocks, TOC activation (focus, `aria-current`, announcement, no tab stops), previous/next (focus kept, ends with `aria-disabled` and description, preferences kept), search (count announcement, document order, `<mark>` in excerpts and block, empty and no-result queries, caption time ranges) and axe on each view. Not verified: smooth scrolling, screen-reader announcements and keyboard use in the loaded extension (Task 9).
