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

- [ ] 3. Implement safe extraction
  - Support selection mode and full-article Readability mode from a cloned DOM.
  - Sanitize extracted content with an explicit allowlist.
  - Map content into validated shared document blocks.
  - Return typed errors for unsupported pages and missing readable content.
  - Add malicious-markup and empty-content tests.
  - _Requirements: R-1, R-2, R-10_

- [ ] 4. Implement the focused reading surface
  - Render the document with semantic structure, main landmark, source information and status region.
  - Implement reflow-safe typography and light, dark and high-contrast themes.
  - Add font scale, line height and content-width controls using shared preferences.
  - Verify keyboard operation and 400% zoom on the demo article.
  - _Requirements: R-3, R-6, R-9_

- [ ] 5. Implement structured navigation and search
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
