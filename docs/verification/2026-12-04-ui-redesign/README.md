# UI redesign screenshots and axe scans, 2026-12-04 (Captions Task 15.d)

**Result:** the Captions side panel (light, Kiroween night dark, high contrast; stopped, active with sample captions, recovery, saved transcript) and the demo lesson page have 0 axe violations in a real browser, and none of the measured views scrolls horizontally at 200 % or 400 % zoom.

## Setup

- Local only: `e2e/scripts/ui-screenshots.ts` with the fake-provider gateway and the Vite demo server from `e2e/src/services.ts`, and the unpacked development build of Captions (`pnpm --filter @accessibility/captions build`). No hosted service was contacted.
- Google Chrome 159.0.8154.59 on macOS (arm64) in a new temporary profile, deleted afterwards. A script drove the browser; no person used it.
- Side panel fixed at 360 × 720 CSS px. Themes come from emulated `prefers-color-scheme` and `prefers-contrast`. The demo page was 1280 × 800 CSS px. 200 % and 400 % zoom are emulated with CDP device metrics (CSS width 180 and 90 px in the panel, 640 and 320 px on the demo page).
- The development build shows the Caption access card, because it uses an access code. The judge build has no such card; it was not photographed because it talks only to the hosted service.

Command:

```sh
VERIFICATION_DIR=docs/verification/2026-12-04-ui-redesign \
  pnpm --filter @accessibility/e2e exec node --experimental-strip-types scripts/ui-screenshots.ts
```

## Views

| View | Screenshot | axe violations |
|---|---|---|
| Demo lesson page, 100 % (viewport and full page) | `screenshots/demo-lesson.png`, `screenshots/demo-lesson-page.png` | 0 |
| Demo lesson page, 200 % / 400 % | `screenshots/demo-lesson-200pct.png`, `screenshots/demo-lesson-400pct.png` | not scanned |
| Panel stopped, light / dark / high contrast | `screenshots/stopped-light.png`, `screenshots/stopped-dark.png`, `screenshots/stopped-high-contrast.png` | 0 / 0 / 0 |
| Panel active with sample captions, light / dark | `screenshots/active-light-page.png`, `screenshots/active-dark-page.png` (live card only: `active-light.png`, `active-dark.png`) | 0 / 0 |
| Live card with the white-on-dark-blue caption colours | `screenshots/active-dark-white-on-blue.png` | not scanned |
| Opened saved transcript, light | `screenshots/saved-transcript-light.png` | 0 |
| Recovery view, dark / light | `screenshots/recovery-dark.png`, `screenshots/recovery-light.png` | 0 / 0 |
| Recovery, active and stopped-after-session at 200 % / 400 % | `screenshots/*-200pct.png`, `screenshots/*-400pct.png` | 0 for stopped-after-session at 100 % |

Raw results: `axe-results.json` (WCAG 2.0–2.2 A/AA and best-practice rules) and `reflow-results.json` (no horizontal overflow in any of the 8 measurements).

## Notes

- axe could not decide two checks on the demo page ("incomplete"): `color-contrast` for one node and `video-caption`. The video has no `<track>`; this project's Captions extension makes its captions. These are not violations, but no person has reviewed them.
- In an earlier run of the same script, axe reported one `color-contrast` violation on the primary Start button right after Stop. axe had read the colour during the 150 ms button colour transition. The script now waits 500 ms before that scan, and the violation did not come back.
- Not checked: screen readers, Edge, Windows, the hosted demo page and representative users.
