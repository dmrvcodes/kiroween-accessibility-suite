# Reader visual redesign: screenshots and axe (2026-12-04)

Reader Task 10.a, branch `reader-ui-skeleton`. Local only: no gateway, no hosted service.

## Method

- Build: `pnpm build` in the worktree (unpacked development builds of Reader and Captions, demo `dist`).
- Browser: Google Chrome 159.0.8154.59 on macOS, launched by Playwright in a fresh temporary profile (`e2e/src/browser.ts`), deleted at the end of the run.
- Content: the built demo article (`apps/demo/dist/article.html`) served by a static server on a free loopback port, extracted with the Reader toolbar action (CDP `Extensions.triggerAction`); the Captions golden export `fixtures/captions-export.kiro.json` given to the file input (the native picker is not opened).
- Script: [`e2e/scripts/reader-screenshots.ts`](../../../e2e/scripts/reader-screenshots.ts):

  ```sh
  VERIFICATION_DIR=docs/verification/2026-12-04-reader-redesign \
    pnpm --filter @accessibility/e2e exec node --experimental-strip-types scripts/reader-screenshots.ts
  ```

- Window 1280 × 800 CSS px. Themes are switched with Reader's own Theme preference. Zoom is CDP viewport emulation (`width / zoom`, device scale factor `zoom`), not Chrome's zoom setting.

## Results

axe-core (WCAG 2.0–2.2 A/AA and best practice, real browser, contrast included): **0 violations in 13 views** ([axe-results.json](axe-results.json)).

| View | Screenshot | axe |
|------|------------|-----|
| Saved documents, empty (direct open) | [library-empty-light](screenshots/library-empty-light.png) | 0 |
| Article, light, heading focused | [article-light](screenshots/article-light.png) | 0 |
| Article, active block after Next block ×3 | [article-light-scrolled](screenshots/article-light-scrolled.png) | 0 |
| Reading preferences open | [article-preferences-open](screenshots/article-preferences-open.png) | 0 |
| Search results in the side column | [article-search-light](screenshots/article-search-light.png) | 0 |
| Article, dark ("Kiroween night") | [article-dark](screenshots/article-dark.png), [scrolled](screenshots/article-dark-scrolled.png) | 0 |
| Article, high contrast | [article-high-contrast](screenshots/article-high-contrast.png) | 0 |
| Article saved ("Saved in Reader.") | [article-saved-light](screenshots/article-saved-light.png) | 0 |
| Saved documents, one document | [library-light](screenshots/library-light.png) | 0 |
| Delete confirmation | [library-delete-confirm-light](screenshots/library-delete-confirm-light.png) | 0 |
| Imported transcript with the resume point | [import-resume-light](screenshots/import-resume-light.png) | 0 |
| After **Continue from 0:12: …** | [import-resume-continued-light](screenshots/import-resume-continued-light.png) | 0 |
| Imported transcript, dark | [import-resume-dark](screenshots/import-resume-dark.png) | 0 |

Emulated zoom ([reflow-results.json](reflow-results.json)): no horizontal scrolling and no element past the right edge at 200 % (640 CSS px) and 400 % (320 CSS px) for the article, Saved documents and the imported transcript (`*-200pct.png`, `*-400pct.png`; each shows the top of the page).

Observations ([observations.json](observations.json)):

- Opening a view focuses the `h1`; its computed outline is `none` and the focus indicator is a focus-coloured underline (no box around the heading).
- The Read aloud player is `position: static` (in flow above the document).
- **Continue from …** moved focus to block `session-1:caption:c1:seg-1`, the golden file's resume target.

## Acceptance scenario

The full local acceptance scenario `pnpm --filter @accessibility/e2e exec playwright test` (Captions with the fake provider, export to Reader, Reader import, resume, Play/Stop, article flow with keyboard-only preferences, save, reload, bookmark and browser restart) passed after the redesign in 54.5 s, with axe 0 violations in its 6 Reader views and no horizontal scrolling at emulated 200 %/400 % for the Reader transcript, article and library (evidence in the git-ignored `e2e/test-results/evidence/`, not committed).

## Design decision recorded by this run

A first run used a sticky Read aloud bar at the bottom of wide windows. axe reported `target-size` on the bookmark label field because the bar partly covered it, and the bar would also cover much of the window with Reader's own text size up to 300 %, which a media query cannot detect. The player is now in flow at the top of the document column. That run's evidence was replaced by this one.

## Not verified

Chrome's real zoom setting, Edge, Windows, VoiceOver and NVDA, listening to speech output, the packaged ZIP, and testing with learners who have low vision.
