# Kiroween Accessibility Suite

A learner with hearing loss misses a sentence in a live web lesson and cannot get it back without stopping the lesson. Today the options are to rewind the video, if it can be rewound, and leave the live explanation; to ask someone what was said; or to rely on a live caption overlay that does not keep what was said. **Captions** answers with **Recover missed moment**, which shows the last 45 seconds of finalized captions, frozen while new captions keep arriving; it also keeps a searchable transcript in the browser and exports the chosen moment to **Reader**, which continues from it in larger text or reads it aloud.

Chrome's built-in Live Caption shows live text, but Captions adds the saved, searchable transcript, the frozen 45-second view and the hand-off to Reader.

**Illustrative scenario:** Mia, a student with mild hearing loss and low vision, misses a sentence during a web lesson. Captions lets her recover that moment while the lesson continues; she exports it to Reader and resumes in larger, calmer text. Mia is a persona for the demo, not a research participant.

The suite is two Chrome extensions. **Captions** is for deaf and hard-of-hearing learners: it turns the audio of the tab you choose into live captions in Chrome's side panel. **Reader** is for learners who need text-to-speech and control over layout: it turns a lesson page into a clean reading view with adjustable text size, spacing, line length and theme, and reads it aloud block by block.

<!-- 45 seconds: .kiro/specs/captions/requirements.md C-13. Frozen while new captions arrive (list unchanged over 7 s while the newer count rose), saved transcript search, export of the selected moment and Reader "Continue from": docs/verification/2026-11-24-task14.md, Acceptance scenario steps 6, 7, 10 and 13; the same hand-off from the Release ZIPs against the hosted service: docs/verification/2026-12-04-release-zip-hosted-smoke.md. -->

Kiroween 2026 submission, category Skeleton Crew.

## Two extensions, one foundation

- **Captions** ([`apps/captions`](apps/captions/README.md)): tab-audio capture, live and provisional captions, saved transcripts with search and bookmarks, **Recover missed moment**, video-time links on the demo page, export to Reader.
- **Reader** ([`apps/reader`](apps/reader/README.md)): safe article or selection extraction, reading preferences, table of contents, search, bookmarks, read aloud, import of Captions transcripts.

Each extension installs on its own. Neither imports code from the other. Both are built on the same packages: [`packages/core`](packages/core) (the accessible document model, transfer bundle, search, bookmarks, preferences and the speech protocol), [`packages/browser`](packages/browser) (per-app IndexedDB storage) and [`packages/ui`](packages/ui) (accessible React primitives and design tokens). Captions also uses the speech gateway in [`apps/speech-gateway`](apps/speech-gateway/README.md). See [docs/skeleton.md](docs/skeleton.md) for the architecture and how a third app would plug in.

## Install

1. Download the Captions and Reader ZIP files from the [Kiroween judge release](https://github.com/dmrvcodes/kiroween-accessibility-suite/releases/tag/kiroween-2026-judge-v2).
2. Unzip each file.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select each unzipped folder. Reader requests clipboard-read permission so its explicit **Paste Captions transcript** action can import a copied transcript.
4. Open the demo lesson: <https://kiroween-accessibility-demo.onrender.com/> (narrated video for Captions) and <https://kiroween-accessibility-demo.onrender.com/article.html> (article for Reader).
5. For Captions, play the video, choose the Captions toolbar button, tick the consent box ("I understand that this tab's audio will be sent to the caption service.") and choose **Start captions**. There is no access code: the extension then requests temporary demo access from the caption service by itself.
6. After selecting a caption in **Recover missed moment**, choose **Export selected moment to Reader**, then **Copy for Reader**. Open Reader and choose **Paste Captions transcript** and **Continue from…**. You can import the downloaded JSON file if clipboard access is unavailable.

Captions requires Chrome 116 or later.

<!-- 116: minimum_chrome_version in apps/captions/wxt.config.ts; checked in the staging build notes of .kiro/specs/captions/tasks.md (2026-12-01). No-code flow (consent, Start, the extension requests its own access, no code field): docs/verification/2026-12-04-hosted-public-demo-browser.md, Result and "First view". Consent label: apps/captions/src/captions/session-controls.tsx. Narrated video served by the hosted demo page: same record, "Scope and environment". -->

## First run: the caption service may be asleep

The hosted caption service runs on a free Render instance that goes to sleep after 15 minutes without traffic ([Render setup](docs/deployment/render.md)). Opening the Captions panel sends one request that starts waking it. In hosted tests it answered 13–18 s after a cold start: 17.4 s and 17.8 s after a panel opened and 13.2 s after Start on 2026-12-02, while the service still returned sample captions ([hosted smoke](docs/verification/2026-12-02-hosted-staging-smoke.md)), and 17.9 s after a panel opened on 2026-12-04, with Deepgram ([hosted Deepgram run](docs/verification/2026-12-04-hosted-deepgram-browser.md)).

When you choose **Start captions** while the service is waking, Captions checks for up to 90 s and shows "Starting the caption service. This can take up to a minute." If the service does not answer, choose Start captions again. Automated tests cover this waiting text, but no recorded run has shown it in a real panel yet, and the no-code Start has been tried only on a service that was already awake.

<!-- 15 minutes: docs/deployment/render.md (Render free plan). 13–18 s, 17.4 s, 17.8 s, 13.2 s: docs/verification/2026-12-02-hosted-staging-smoke.md (fake provider). 17.9 s: docs/verification/2026-12-04-hosted-deepgram-browser.md, "Cold gateway wake"; the same record lists the waking text in a real panel as not verified. Warm gateway at the no-code Start: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Not verified". 90 s: apps/captions/tests/gateway-wake.test.ts ("never waking": unreachable after 90–98 s). -->

## Checked on the hosted service

On 2026-12-04, in a new Chrome 159 profile on macOS, the judge build of Captions ran on the hosted demo page against the hosted caption service with Deepgram ([record](docs/verification/2026-12-04-hosted-public-demo-browser.md)). The video carried the project owner's narration, released under CC0 ([content rights](apps/demo/CONTENT-RIGHTS.md)). No access code was entered: after consent and Start, the extension got its own temporary access and reached "Active" in 1.22 s, with the service already awake. The narration produced 37 final captions. Finals appeared 0.55 s after their speech at the median and 0.86 s at the 95th percentile, measured on the 25 of 37 finals that could be matched to speech times. **Recover missed moment** moved focus to the missed moment, and Stop released the capture. A script drove the browser; no person used it.

The word error rate in that run was 15.0 % (21 errors in 140 words). This was measured on the lesson script that was also used while tuning, not on a held-out set: two readings of the script were compared, and vocabulary hints were tried on the second reading, which is the recording in the demo video ([direct run](docs/verification/2026-12-04-deepgram-human-voice.md)). A held-out passage and its scoring rules are written down, but no held-out result exists yet ([protocol](docs/verification/2026-12-04-held-out-eval-protocol.md)).

<!-- HELD-OUT: insert WER x/59 and final-caption latency p50/p95 (n) from docs/verification/<file> when the run exists -->

In a 20-minute local run with sample captions from the fake provider, Captions kept 599 final captions with 0 duplicates and 0 gaps ([Task 14 record](docs/verification/2026-11-24-task14.md)).

The compact Captions stage and copy/paste Reader handoff passed a [judge-ZIP hosted browser smoke](docs/verification/2026-12-04-ux-handoff.md). Across four extension views it found zero axe violations and no horizontal overflow at viewport-emulated 200% or 400% zoom. This automated result does not cover screen-reader behavior.

<!-- Chrome 159, 1.22 s (warm), 37, 15.0 %, 21, 140, p50 0.55 s, p95 0.86 s, 25 of 37 matched: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Scope and environment" and "Results". Same recording (89.9 s, reading 2), two readings, vocabulary hints (keyterm) tried on reading 2 and reverted: docs/verification/2026-12-04-deepgram-human-voice.md. Held-out status ("No held-out WER or latency result exists yet"): docs/verification/2026-12-04-held-out-eval-protocol.md. 20 minutes (1,200 s), 599, 0 duplicates, 0 gaps: docs/verification/2026-11-24-task14.md, "Soak (fake provider)". CC0: apps/demo/CONTENT-RIGHTS.md, lesson-narrated.webm (commits ff5c3cb, e27b269). -->

## Privacy and processing

- **Captions** captures tab audio only after you tick the consent checkbox and choose **Start captions**, and stops when you choose **Stop captions**.
- The audio goes through the project gateway (the caption service, hosted on Render) to Deepgram (model `nova-3`) for speech recognition. Deepgram processes it under its own data-handling terms. The gateway forwards audio and discards it; it stores no raw audio and no transcripts, and its logs hold only codes and counts.
- Transcripts, bookmarks and preferences stay in your browser, in each app's own IndexedDB database. Captions keeps only a short-lived demo credential for the browser session, and the judge build asks for it only after you choose Start.
- When you choose **Copy for Reader**, the exported transcript remains in your operating system clipboard until another copy replaces it. Reader reads the clipboard only when you choose **Paste Captions transcript**; file import is still available.
- When the Captions panel opens it sends one `GET /health` request with no user data to the caption service, so a sleeping service starts waking. Reconnects of the panel do not repeat it.
- Local and staging builds use a fake provider that returns **sample captions** and does not recognize speech. The panel says so.
- **Reader** reads a page only after you choose its toolbar button, and extraction, cleaning and storage happen in your browser. It picks on-device voices by itself; network voices offered by the browser are labelled and are used only if you choose one.

<!-- nova-3: render.yaml sets SPEECH_PROVIDER=deepgram and no DEEPGRAM_MODEL; default in apps/speech-gateway/src/providers/deepgram/deepgram-provider.ts; docs/verification/2026-12-03-deepgram-local.md. Gateway storage and logs: apps/speech-gateway/README.md. -->

## Known limitations

- All judges share one public demo allowance on the hosted service: up to two caption streams at a time and 36,000 s (10 hours) of audio in total. The caption service counts this in memory, so the count starts again whenever the free instance restarts. If both slots are occupied, the judge build asks you to try again later; a stream lasts at most 15 minutes. When the audio allowance is used up, the panel says so. The capacity limit was verified over hosted WebSockets, but neither limit message has been seen in the browser panel yet.
- Each caption stream is limited to 15 minutes. Start again to continue.
- The free instance sleeps after 15 minutes without traffic and needs time to wake (see [First run](#first-run-the-caption-service-may-be-asleep)).
- Desktop Chrome only. Edge is intended but has not been tried (see below). Mobile browsers, Safari and Firefox are out of scope. English speech and English interface only.
- Recognition accuracy has been measured only on the lesson script that was also used while tuning, in one recording of one speaker, the project owner, in one room. Through the browser and the hosted service, the word error rate was 15.0 %; the same file sent straight to a local gateway scored 9.3 %, and the cause of the difference is not known ([hosted run](docs/verification/2026-12-04-hosted-public-demo-browser.md), [direct run](docs/verification/2026-12-04-deepgram-human-voice.md)). Deepgram hears "refraction" as "reflection" in this recording, so some captions say the opposite of the lesson. Other voices, microphones and rooms have not been tried.
- Video-time links work only for the video on the demo page.
- Reader limitations (lists, tables, iframes, speech pause) are listed in [apps/reader/README.md](apps/reader/README.md).

<!-- Shared allowance: render.yaml SPEECH_GATEWAY_PUBLIC_DEMO=true (one "public-demo" grant for every judge-build user, apps/speech-gateway/src/auth/create-access.ts), SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS=2, SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS=2, SPEECH_GATEWAY_GRANT_AUDIO_SECONDS=36000; hosted admission: docs/verification/2026-12-04-hosted-parallel-streams.md. In-memory reset: apps/speech-gateway/README.md "Restart semantics". Message wording: apps/captions/src/captions/session-view.ts and captions-app.tsx. 15 minutes per stream: render.yaml SPEECH_GATEWAY_MAX_SESSION_SECONDS=900, checked by apps/speech-gateway/tests/units.test.ts. 15 minutes sleep: docs/deployment/render.md. Accuracy: docs/verification/2026-12-04-hosted-public-demo-browser.md and 2026-12-04-deepgram-human-voice.md. -->

## Not yet verified

- Screen readers (VoiceOver, NVDA) on this build.
- Windows and Edge. The recorded browser runs used Google Chrome 158 and 159 on macOS.
- Listening to the captured tab audio and Reader's speech output. A scripted hosted run loaded both extensions from the Release ZIP contents and verified export, import, resume focus and a speech-controller state change ([record](docs/verification/2026-12-04-release-zip-hosted-smoke.md)).
- A Start on a sleeping caption service with the no-code flow, and the "Starting the caption service…" text in a real panel.
- Video-time links with Deepgram captions on the hosted service. Links were checked with sample captions on 2026-12-02; export with Deepgram captions passed in the [Release ZIP hosted smoke](docs/verification/2026-12-04-release-zip-hosted-smoke.md).
- Two simultaneous browser audio sessions. The hosted gateway admitted two protocol sessions, refused a third and reused a freed slot; simultaneous transcription quality and latency have not been measured.
- Chrome's own zoom setting (200 % and 400 % were checked only by viewport emulation).
- Testing with learners who have low vision or hearing loss. None has taken place yet.

<!-- Chrome 158: docs/verification/2026-11-24-task14.md. Chrome 159: docs/verification/2026-12-02-hosted-staging-smoke.md and both 2026-12-04 hosted records. Release ZIP, cold no-code Start, two parallel streams, screen readers, Windows, Edge: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Not verified". Waking text: docs/verification/2026-12-04-hosted-deepgram-browser.md, "Not verified". Video-time links with sample captions: docs/verification/2026-12-02-hosted-staging-smoke.md. Export: docs/verification/2026-11-24-task14.md. One stream: render.yaml. Zoom emulation (200 %, 400 %): docs/verification/2026-11-24-task14.md. -->

## More documentation

- [docs/skeleton.md](docs/skeleton.md): shared contracts and how to add a third app.
- [docs/kiro.md](docs/kiro.md): how Kiro specs and steering drove the work.
- [docs/development.md](docs/development.md): local setup, commands, quality gate, CI and judge build preparation.
- [docs/judging/deployment.md](docs/judging/deployment.md): the hosted judge deployment.
- [docs/judging/readiness-gates.md](docs/judging/readiness-gates.md): confirmed judging evidence and remaining submission gates.
- Verification records in [docs/verification/](docs/verification/).
- Specs in [`.kiro/specs/`](.kiro/specs/) and steering in [`.kiro/steering/`](.kiro/steering/).

## License

MIT, see [LICENSE](LICENSE). Rights for the demo content are in [apps/demo/CONTENT-RIGHTS.md](apps/demo/CONTENT-RIGHTS.md).
