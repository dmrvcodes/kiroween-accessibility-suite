# Devpost draft: Kiroween Accessibility Suite

<!-- Skeleton Crew. Sources for every number are in comments. Replace RELEASE_URL before submitting. -->

## Inspiration

A learner with hearing loss who misses a sentence cannot rewind a live lesson without losing it. A learner with low vision fights small text and clutter. We built a tool for each, on one shared base.

## What it does

**Captions** captures the audio of a tab you choose, only after consent and Start, and shows live captions in Chrome's side panel, with provisional text labelled. The transcript stays in your browser, searchable, with bookmarks. **Recover missed moment** holds the last 45 seconds of finalized captions still while new ones are counted; **Return to live captions** takes you back. On the demo video, a caption can move the video to its moment. **Export to Reader** saves a portable file.

**Reader** turns a lesson page or selection into a clean reading view with adjustable text size, spacing, line length and theme, a table of contents, search, bookmarks and read-aloud. It imports a Captions export and offers to continue from the selected caption.

<!-- 45 s: .kiro/specs/captions/requirements.md C-13 -->

## How we built it

A pnpm monorepo in strict TypeScript. Three shared packages: `core` (document model, transfer bundle, search, bookmarks, preferences, speech protocol; no browser APIs), `browser` (per-app IndexedDB storage) and `ui` (accessible React primitives and tokens). Two WXT extensions sit on top; neither imports the other.

In Captions, the service worker owns the session, an offscreen document owns capture and the WebSocket, and the side panel is only a view. A Fastify gateway keeps the Deepgram key server-side, issues a quota-bound temporary demo credential, enforces limits and streams to Deepgram `nova-3`.

Kiro specs and steering drove the work: 3 specs, 110 EARS criteria, 33 tasks ([details](../kiro.md)). Deployment, Render configuration and browser verification were driven from Claude Code.

<!-- 3, 110, 33: docs/kiro.md. nova-3: render.yaml, deepgram-provider.ts default -->

## Challenges we ran into

- **A sleeping free server.** Waking took 13–18 s. We specified the timers, then built a wake loop with plain status text. The hosted smoke showed the warm-up request repeating on every service-worker restart; after the fix an open panel sends 1 request instead of 4.
- **Extension lifecycles.** In hosted retests the panel stuck at "Checking caption access" three times (missing startup handshake, reconnect loop, React StrictMode) before the fourth retest passed.
- **Video time.** The video can pause, seek or change speed, so only captions inside one stretch of steady playback get a video link.

<!-- 13–18 s, 1 vs 4: docs/verification/2026-12-02-hosted-staging-smoke.md. Retests: docs/verification/2026-12-01-hosted-staging-smoke.md -->

## Accomplishments that we're proud of

- A 20-minute run with sample captions: 599 final captions, 0 duplicates, 0 gaps.
- axe-core: 0 violations on 10 Captions and Reader views in a real browser.
- 702 automated tests, including fast-check properties, passed on 2026-12-03.
- Through a local gateway, Deepgram transcribed a 140-word synthetic narration with 0.7 % word error rate; finals arrived 0.22 s (median) after each phrase.

<!-- 20 min, 599, 0, 0, 10: docs/verification/2026-11-24-task14.md. 702: .kiro/specs/captions/tasks.md, 2026-12-03 note. 140, 0.7 %, 0.22 s: docs/verification/2026-12-03-deepgram-local.md -->

## What we learned

- Write time budgets into the spec as an ordered contract (provider 10 s < gateway 12 s < client 18 s) before coding.
- Hosted smoke tests find lifecycle bugs that unit tests miss.
- Label uncertainty: provisional text, gaps and sample captions.

<!-- 10/12/18 s: .kiro/specs/captions/tasks.md, 2026-12-02 Task 15.a note -->

## What's next

- A narrated demo video with licensed speech.
- Live Deepgram through the browser on the hosted service.
- VoiceOver and NVDA checks, Edge and Windows.
- Sessions with learners who have low vision or hearing loss.

## Built with

TypeScript, React, WXT, Chrome extension APIs (tabCapture, offscreen, sidePanel, scripting), AudioWorklet, Web Speech API, Zod, Dexie, IndexedDB, Mozilla Readability, DOMPurify, Fastify, ws, Deepgram, Vitest, fast-check, Playwright, axe-core, pnpm, Render, GitHub Actions, Kiro, Claude Code.

## Testing instructions

**Install.** Download the Captions and Reader ZIPs from [RELEASE_URL](RELEASE_URL) and unzip both. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select each folder. Captions needs Chrome 116 or later.

**Access:** the judging build requests temporary demo access when you choose Start captions.

**First run.** The caption service sleeps after 15 minutes without traffic. Opening the Captions panel starts waking it (13–18 s in our test). If you choose Start sooner, Captions keeps checking for up to 90 s and shows "Starting the caption service. This can take up to a minute." The new automatic access path still needs a hosted browser check.

<!-- 15 min: docs/deployment/render.md. 13–18 s: 2026-12-02 smoke. 90 s: apps/captions/tests/gateway-wake.test.ts. 116: apps/captions/wxt.config.ts -->

**Demo:** <https://kiroween-accessibility-demo.onrender.com/>

**Captions in 60 seconds**

1. Open the demo page and play the video.
2. Choose the Captions toolbar button to open the side panel.
3. Tick the consent box and choose **Start captions**. Temporary demo access is requested automatically. Captions appear as the video speaks (see the note below).
5. Choose **Recover missed moment**, read the frozen captions, then **Return to live captions**.
6. Choose **Export transcript to Reader** (or, in the recovery view, select a caption and choose **Export selected moment to Reader**).

**Reader in 60 seconds**

1. Open `/article.html` on the demo site and choose the Reader toolbar button. Read the article, or choose **Import Captions transcript**, pick the exported file and choose **Continue from…**.
2. Open **Reading preferences** and change **Text size** and **Theme**.
3. Choose **Play**.

**Not yet verified:** live Deepgram through the browser on the hosted service (hosted runs used sample captions), screen readers, Edge and Windows. The demo video currently has a test tone instead of speech, so Deepgram has nothing to recognize until the narrated version is published. No testing with learners who have disabilities has taken place yet.

<!-- Part 2: update this note and step 4 when the narrated video is live. -->
