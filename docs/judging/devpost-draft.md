# Devpost draft: Kiroween Accessibility Suite

<!-- Skeleton Crew. Sources for every number are in comments. -->

## Inspiration

Imagine Mia, a student with both mild hearing loss and low vision, following a web lesson. When she misses a sentence, she needs to find it without losing the live explanation; later she needs the same material in larger, calmer text. Mia is an illustrative persona, not a research participant: we have not yet tested this with learners who have disabilities.

## What it does

**Captions** captures the audio of a tab you choose, only after consent and Start, and shows live captions in Chrome's side panel, with provisional text labelled. The transcript stays in your browser, searchable, with bookmarks. **Recover missed moment** holds the last 45 seconds of finalized captions still while new ones are counted; **Return to live captions** takes you back. On the demo video, a caption can move the video to its moment. **Export to Reader** saves a portable file.

**Reader** turns a lesson page or selection into a clean reading view with adjustable text size, spacing, line length and theme, a table of contents, search, bookmarks and read-aloud. It imports a Captions export and offers to continue from the selected caption.

In one flow, Mia captions a lesson, recovers the sentence she missed, exports that moment and continues in Reader at the same place. The two extensions install independently and exchange only a validated file.

<!-- 45 s: .kiro/specs/captions/requirements.md C-13 -->

## How we built it

We used Kiro steering and three specs to define the shared foundation, Reader and Captions: 110 EARS criteria became 33 top-level tasks with requirement IDs and verification notes. One concrete cycle was the sleeping caption service: C-3/C-5 specified the visible waiting state and timer order (provider 10 s < gateway 12 s < client 18 s); hosted smoke found repeated warm-up requests, and the fix reduced them from four to one in a 100 s check. The specs and the test evidence remain in the repository ([Kiro record](../kiro.md)).

The implementation is a pnpm monorepo in strict TypeScript. Three shared packages: `core` (document model, transfer bundle, search, speech protocol; no browser APIs), `browser` (per-app IndexedDB storage) and `ui` (accessible React primitives and tokens). Two WXT extensions sit on top; neither imports the other.

In Captions, the service worker owns the session, an offscreen document owns capture and the WebSocket, and the side panel is only a view. A Fastify gateway keeps the Deepgram key server-side, issues quota-bound public demo credentials and streams to Deepgram `nova-3`.

Deployment, Render configuration and browser verification were driven from Claude Code. We do not claim that hooks or MCP were used in Kiro.

<!-- 3, 110, 33: docs/kiro.md. nova-3: render.yaml, deepgram-provider.ts default. Public demo grant: render.yaml SPEECH_GATEWAY_PUBLIC_DEMO=true; docs/verification/2026-12-04-hosted-public-demo-browser.md -->

## Challenges we ran into

- **A sleeping free server.** Waking took 13–18 s, so we built a wake loop with plain status text and stopped the warm-up request repeating on every service-worker restart.
- **Similar words.** Deepgram hears "refraction" as "reflection" in our narration, which reverses the lesson. Vocabulary hints traded one error for another.
- **Video time.** The video can pause, seek or change speed, so only captions inside one stretch of steady playback get a video link.

<!-- 13–18 s and the repeated warm-up request: docs/verification/2026-12-02-hosted-staging-smoke.md (17.9 s on 2026-12-04: docs/verification/2026-12-04-hosted-deepgram-browser.md). Refraction/reflection and vocabulary hints: docs/verification/2026-12-04-deepgram-human-voice.md -->

## Accomplishments that we're proud of

- On the hosted service, from a new Chrome profile with an already-awake gateway: Start to "Active" in 1.22 s, then 37 final captions of the owner's narration at 15.0 % word error rate (21 errors / 140 words). Final text appeared 0.55 s after speech at the median of 25 matched captions; p95 was 0.86 s.
- A 20-minute run with sample captions: 599 final captions, 0 duplicates, 0 gaps.
- axe-core: 0 violations on 10 Captions and Reader views in the deterministic browser test; a separate release-ZIP hosted run found 0 violations in four judge-build views and no horizontal overflow at 200% or 400% in those views.
- 702 automated tests, including fast-check properties, passed on 2026-12-03.

<!-- 1.22 s, 37, 15.0 %, 0.55 s (p50 of the 25 finals matched to speech times): docs/verification/2026-12-04-hosted-public-demo-browser.md. 20 min, 599, 0, 0, 10: docs/verification/2026-11-24-task14.md. 702: .kiro/specs/captions/tasks.md, 2026-12-03 note -->

## What we learned

- Write time budgets into the spec as an ordered contract (provider 10 s < gateway 12 s < client 18 s) before coding.
- Hosted smoke tests find lifecycle bugs that unit tests miss.
- Label uncertainty: provisional text, gaps and sample captions.

<!-- 10/12/18 s: .kiro/specs/captions/tasks.md, 2026-12-02 Task 15.a note -->

## What's next

- More voices, microphones and rooms, and a lesson script without the refraction/reflection pair.
- VoiceOver and NVDA checks, Edge and Windows.
- Sessions with learners who have low vision or hearing loss.

## Built with

TypeScript, React, WXT, Chrome extension APIs (tabCapture, offscreen, sidePanel, scripting), AudioWorklet, Web Speech API, Zod, Dexie, IndexedDB, Mozilla Readability, DOMPurify, Fastify, ws, Deepgram, Vitest, fast-check, Playwright, axe-core, pnpm, Render, GitHub Actions, Kiro, Claude Code.

## Testing instructions

**Install.** Download the Captions and Reader ZIPs from the [Kiroween judge release](https://github.com/dmrvcodes/kiroween-accessibility-suite/releases/tag/kiroween-2026-judge) and unzip both. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select each folder. Captions needs Chrome 116 or later.

**Privacy.** Audio goes through our gateway to Deepgram only after consent and Start. The gateway stores no raw audio or transcripts; transcripts stay in your browser.

**Limits.** All judges share up to two streams at a time (15 minutes each) and 10 hours of audio, reset when the server restarts. If both streams are occupied, try again later. The free server sleeps after 15 minutes idle; opening the panel starts waking it (13–18 s in our tests), and Start waits up to 90 s.

<!-- 116: apps/captions/wxt.config.ts. 2 streams: render.yaml and docs/verification/2026-12-04-hosted-parallel-streams.md. 15 min (900 s), 10 h (36,000 s), reset on restart: render.yaml, apps/speech-gateway/README.md. Message wording: apps/captions/src/captions/session-view.ts. 15 min sleep: docs/deployment/render.md. 13–18 s: docs/verification/2026-12-02-hosted-staging-smoke.md (fake provider); 17.9 s: docs/verification/2026-12-04-hosted-deepgram-browser.md. 90 s: apps/captions/tests/gateway-wake.test.ts -->

**Demo:** <https://kiroween-accessibility-demo.onrender.com/> (narrated by the project owner, CC0)

**Captions in 60 seconds** (no access code)

1. Open the demo page and play the video.
2. Choose the Captions toolbar button to open the side panel.
3. Tick the consent box and choose **Start captions**. The extension requests temporary access itself. Deepgram captions appear as the narrator speaks.
4. Choose **Recover missed moment**, read the frozen captions, then **Return to live captions**.
5. Choose **Export transcript to Reader** (or, in the recovery view, select a caption and choose **Export selected moment to Reader**).

**Reader in 60 seconds**

1. Open `/article.html` on the demo site and choose the Reader toolbar button. Read the article, or choose **Import Captions transcript**, pick the exported file and choose **Continue from…**.
2. Open **Reading preferences** and change **Text size** and **Theme**.
3. Choose **Play**.

<!-- 60 seconds: a target for each walkthrough, not a measured time. CC0 narration: apps/demo/CONTENT-RIGHTS.md (commits ff5c3cb, e27b269); served by the hosted demo page, and the no-code flow: docs/verification/2026-12-04-hosted-public-demo-browser.md -->

**Not yet verified:** screen readers, Edge, Windows, a deliberately cold no-code Start, the waking message in a real panel, video links with Deepgram captions, and audible output. The [Release ZIP hosted smoke](../verification/2026-12-04-release-zip-hosted-smoke.md) passed export to Reader, resume focus and a speech-controller state change. Accuracy comes from one recording of one speaker. No testing with learners who have disabilities has taken place yet.

<!-- Not verified: docs/verification/2026-12-04-hosted-public-demo-browser.md "Not verified"; sample-caption checks: docs/verification/2026-12-02-hosted-staging-smoke.md (video links), docs/verification/2026-11-24-task14.md (export); one speaker: docs/verification/2026-12-04-deepgram-human-voice.md -->
