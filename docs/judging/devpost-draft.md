# Devpost draft: Kiroween Accessibility Suite

<!-- Skeleton Crew. Sources for every number are in comments. -->

## Inspiration

A learner with hearing loss misses a sentence in a live web lesson and cannot get it back without stopping the lesson. Today they rewind the video if it can be rewound, ask someone, or rely on a live caption overlay that does not keep what was said. Chrome's built-in Live Caption shows live text, but we wanted a way back to that sentence while the lesson keeps going.

Mia, our demo learner, is an illustrative persona, not a research participant. We have not yet tested with learners who have disabilities.

## What it does

**Recover missed moment** in Captions shows the last 45 seconds of finalized captions, frozen while new captions keep arriving and are counted; **Return to live captions** goes back. The transcript stays in your browser, searchable, with bookmarks. **Export selected moment to Reader** saves that moment in a validated file. Choose **Copy for Reader**, then **Paste Captions transcript** in Reader to continue from the selected caption in larger text or read it aloud. The downloaded file remains an import option.

Captions hears only the tab you choose, after consent and Start, and labels provisional text. On the demo video, a caption can move the video to its moment. Reader also turns lesson pages into an adjustable reading view. The extensions install independently.

<!-- 45 s: .kiro/specs/captions/requirements.md C-13. Frozen list while the newer count rose, search, bookmarks, export of the selected moment, Continue from: docs/verification/2026-11-24-task14.md, Acceptance scenario steps 6, 7, 10 and 13; docs/verification/2026-12-04-release-zip-hosted-smoke.md -->

## How we built it

Kiro steering set the users, boundaries and accessibility rules, and three Kiro specs turned them into requirements, designs and tasks. For the sleeping free server, criteria C-3 and C-5 required a visible waiting state and a timer order, provider 10 s < gateway 12 s < client 18 s; the client timer and wake loop were built against it. A hosted smoke test then found two defects the test suite had missed: a warm-up request repeated on every service-worker restart, and an empty status box. The fix cut warm-up requests from four to one in a 100 s local check ([Kiro record](../kiro.md)).

<!-- C-3, C-5, 10/12/18 s: .kiro/specs/captions/tasks.md, "2026-12-02 — Task 15.a" note. Commit order on 2026-12-02: gateway fix b6fac89 (16:57:28), spec 3040cee (16:57:34), client timer 3e88fed (17:15:05), wake loop c7042e3 (20:26:13); docs/kiro.md. Three specs: docs/kiro.md, "Repository counts". Two defects, 4 → 1 GET /health, 100 s against a local counting server: docs/verification/2026-12-02-hosted-staging-smoke.md, "Findings" and "Fixes on 2026-12-03". -->

The code is a pnpm monorepo in strict TypeScript: shared `core` (document model, transfer bundle, speech protocol; no browser APIs), `browser` (IndexedDB) and `ui` (accessible React primitives) packages under two WXT extensions that do not import each other. fast-check properties cover transcript reduction, time mapping, transfer round trips and the wake loop. A Fastify gateway keeps the Deepgram key server-side.

Deployment, Render configuration and browser verification were driven from Claude Code.

<!-- fast-check files: docs/kiro.md, "Repository counts". Public demo grant: render.yaml SPEECH_GATEWAY_PUBLIC_DEMO=true; docs/verification/2026-12-04-hosted-public-demo-browser.md -->

## Challenges we ran into

- **A sleeping free server.** Waking took 13–18 s, so we built a wake loop with plain status text.
- **Similar words.** Deepgram hears "refraction" as "reflection" in our narration, which reverses the lesson; vocabulary hints traded one error for another.
- **Video time.** Pausing, seeking and speed changes limit video links to steady playback.

<!-- 13–18 s: docs/verification/2026-12-02-hosted-staging-smoke.md (17.9 s on 2026-12-04: docs/verification/2026-12-04-hosted-deepgram-browser.md). Refraction/reflection and vocabulary hints: docs/verification/2026-12-04-deepgram-human-voice.md -->

## Accomplishments that we're proud of

- **Hosted, service awake, new Chrome profile:** Start to "Active" in 1.22 s; finals 0.55 s after speech at the median, 0.86 s at p95 (25 of 37 finals matched).
- **Word error rate 15.0 %** (21 errors / 140 words) on the owner's narration of the lesson script also used while tuning (two readings, vocabulary-hint experiments); not a held-out result. <!-- HELD-OUT: insert WER x/59 and final-caption latency p50/p95 (n) from docs/verification/<file> when the run exists -->
- **20 minutes with sample captions:** 599 finals, 0 duplicates, 0 gaps.
- **Hand-off from the judge ZIPs:** a scripted hosted run passed Recover, export, explicit copy/paste into Reader and Continue from, with 0 axe-core violations in four views and no horizontal overflow at emulated 200 % or 400 %.

<!-- 1.22 s (warm), 37, 15.0 %, 21/140, p50 0.55 s, p95 0.86 s, 25 of 37 matched: docs/verification/2026-12-04-hosted-public-demo-browser.md. Tuning set (two readings, keyterm hints tried on reading 2, the demo recording): docs/verification/2026-12-04-deepgram-human-voice.md. 20 min, 599, 0, 0: docs/verification/2026-11-24-task14.md. ZIP clipboard hand-off, 4 views, 0 violations, 200 %/400 % viewport emulation: docs/verification/2026-12-04-ux-handoff.md -->

## What we learned

- Put time budgets in the spec as an ordered contract before coding.
- Hosted smoke tests find lifecycle bugs that unit tests miss.
- Label uncertainty: provisional text, gaps, sample captions.

## What's next

- Score the held-out passage; try more voices, microphones and rooms.
- VoiceOver, NVDA, Edge and Windows.
- Sessions with learners who have low vision or hearing loss.

<!-- Held-out passage: docs/verification/2026-12-04-held-out-eval-protocol.md -->

## Built with

TypeScript, React, WXT, Chrome extension APIs (tabCapture, offscreen, sidePanel, scripting), AudioWorklet, Web Speech API, Zod, Dexie, IndexedDB, Mozilla Readability, DOMPurify, Fastify, ws, Deepgram, Vitest, fast-check, Playwright, axe-core, pnpm, Render, GitHub Actions, Kiro, Claude Code.

## Testing instructions

**Install.** Download both ZIPs from the [Kiroween judge release](https://github.com/dmrvcodes/kiroween-accessibility-suite/releases/tag/kiroween-2026-judge-v2) and unzip them. In `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select each folder. Captions needs Chrome 116 or later. Reader asks for clipboard-read permission for the explicit Paste action.

**Privacy.** Audio goes through our gateway to Deepgram only after consent and Start. The gateway stores no audio or transcripts.

**Limits.** Judges share two streams at a time (15 minutes each) and 10 hours of audio, reset when the server restarts. If both are busy, try later. The free server sleeps after 15 idle minutes; opening the panel starts waking it (13–18 s in our tests), and Start waits up to 90 s.

<!-- 116: apps/captions/wxt.config.ts. 2 streams: render.yaml and docs/verification/2026-12-04-hosted-parallel-streams.md. 15 min (900 s), 10 h (36,000 s), reset on restart: render.yaml, apps/speech-gateway/README.md. Message wording: apps/captions/src/captions/session-view.ts. 15 min sleep: docs/deployment/render.md. 13–18 s: docs/verification/2026-12-02-hosted-staging-smoke.md (fake provider); 17.9 s: docs/verification/2026-12-04-hosted-deepgram-browser.md. 90 s: apps/captions/tests/gateway-wake.test.ts -->

**Demo:** <https://kiroween-accessibility-demo.onrender.com/> (narrated by the project owner, CC0)

**Captions** (no access code)

1. Play the demo video and choose the Captions toolbar button.
2. Tick the consent box and choose **Start captions**; the extension requests temporary access itself.
3. Choose **Recover missed moment**.
4. Select a caption, choose **Export selected moment to Reader**, then **Copy for Reader** and **Return to live captions**.

**Reader**

1. Open `/article.html` and choose the Reader toolbar button. Read the article, or choose **Paste Captions transcript** and **Continue from…**. If clipboard access fails, choose **Import Captions transcript** and pick the downloaded file.
2. In **Reading preferences**, change **Text size** and **Theme**.
3. Choose **Play**.

<!-- CC0 narration: apps/demo/CONTENT-RIGHTS.md (commits ff5c3cb, e27b269); served by the hosted demo page, and the no-code flow: docs/verification/2026-12-04-hosted-public-demo-browser.md. Export, then Return: docs/verification/2026-11-24-task14.md, Acceptance scenario steps 7 and 8 -->

**Not yet verified:** screen readers, Edge, Windows, a cold no-code Start, the waking message in a real panel, video links with Deepgram captions, and audible output.

<!-- Not verified: docs/verification/2026-12-04-hosted-public-demo-browser.md "Not verified"; docs/verification/2026-12-04-release-zip-hosted-smoke.md (audible output); video links checked only with sample captions: docs/verification/2026-12-02-hosted-staging-smoke.md; one speaker: docs/verification/2026-12-04-deepgram-human-voice.md -->
