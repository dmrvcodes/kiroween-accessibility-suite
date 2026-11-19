# Reader Tasks

- [ ] 1. Scaffold the Reader WXT application
  - Add WXT configuration, Manifest V3 entrypoints and an extension-owned Reader page.
  - Configure only `activeTab`, `scripting` and storage-related permissions required by implemented behavior.
  - Prove the toolbar action can open the Reader page with a typed placeholder message.
  - _Requirements: R-1, R-3, R-10_

- [ ] 2. Build the controlled demo article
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
