# Kiroween Accessibility Suite

**Illustrative scenario:** Mia, a student with mild hearing loss and low vision, misses a sentence during a web lesson. Captions lets her recover that moment while the lesson continues; she exports it to Reader and resumes in larger, calmer text. Mia is a persona for the demo, not a research participant.

Two Chrome extensions for learners who miss part of a web lesson. **Captions** is for deaf and hard-of-hearing learners: it turns the audio of the tab you choose into live captions, keeps a searchable transcript in your browser, and lets you look back at the last 45 seconds of finalized captions while the live captions keep running. **Reader** is for learners who need text-to-speech and control over layout: it turns a lesson page into a clean reading view with adjustable text size, spacing, line length and theme, and reads it aloud block by block. A Captions transcript can be exported and opened in Reader at the moment you selected.

<!-- 45 seconds: .kiro/specs/captions/requirements.md C-13 -->

Kiroween 2026 submission, category Skeleton Crew.

## Two extensions, one foundation

- **Captions** ([`apps/captions`](apps/captions/README.md)): tab-audio capture, live and provisional captions, saved transcripts with search and bookmarks, **Recover missed moment**, video-time links on the demo page, export to Reader.
- **Reader** ([`apps/reader`](apps/reader/README.md)): safe article or selection extraction, reading preferences, table of contents, search, bookmarks, read aloud, import of Captions transcripts.

Each extension installs on its own. Neither imports code from the other. Both are built on the same packages: [`packages/core`](packages/core) (the accessible document model, transfer bundle, search, bookmarks, preferences and the speech protocol), [`packages/browser`](packages/browser) (per-app IndexedDB storage) and [`packages/ui`](packages/ui) (accessible React primitives and design tokens). Captions also uses the speech gateway in [`apps/speech-gateway`](apps/speech-gateway/README.md). See [docs/skeleton.md](docs/skeleton.md) for the architecture and how a third app would plug in.

## Install

1. Download the Captions and Reader ZIP files from the [Kiroween judge release](https://github.com/dmrvcodes/kiroween-accessibility-suite/releases/tag/kiroween-2026-judge).
2. Unzip each file.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select each unzipped folder.
4. Open the demo lesson: <https://kiroween-accessibility-demo.onrender.com/> (narrated video for Captions) and <https://kiroween-accessibility-demo.onrender.com/article.html> (article for Reader).
5. For Captions, play the video, choose the Captions toolbar button, tick the consent box ("I understand that this tab's audio will be sent to the caption service.") and choose **Start captions**. There is no access code: the extension then requests temporary demo access from the caption service by itself.

Captions requires Chrome 116 or later.

<!-- 116: minimum_chrome_version in apps/captions/wxt.config.ts; checked in the staging build notes of .kiro/specs/captions/tasks.md (2026-12-01). No-code flow (consent, Start, the extension requests its own access, no code field): docs/verification/2026-12-04-hosted-public-demo-browser.md, Result and "First view". Consent label: apps/captions/src/captions/session-controls.tsx. Narrated video served by the hosted demo page: same record, "Scope and environment". -->

## First run: the caption service may be asleep

The hosted caption service runs on a free Render instance that goes to sleep after 15 minutes without traffic ([Render setup](docs/deployment/render.md)). Opening the Captions panel sends one request that starts waking it. In hosted tests it answered 13–18 s after a cold start: 17.4 s and 17.8 s after a panel opened and 13.2 s after Start on 2026-12-02, while the service still returned sample captions ([hosted smoke](docs/verification/2026-12-02-hosted-staging-smoke.md)), and 17.9 s after a panel opened on 2026-12-04, with Deepgram ([hosted Deepgram run](docs/verification/2026-12-04-hosted-deepgram-browser.md)).

When you choose **Start captions** while the service is waking, Captions checks for up to 90 s and shows "Starting the caption service. This can take up to a minute." If the service does not answer, choose Start captions again. Automated tests cover this waiting text, but no recorded run has shown it in a real panel yet, and the no-code Start has been tried only on a service that was already awake.

<!-- 15 minutes: docs/deployment/render.md (Render free plan). 13–18 s, 17.4 s, 17.8 s, 13.2 s: docs/verification/2026-12-02-hosted-staging-smoke.md (fake provider). 17.9 s: docs/verification/2026-12-04-hosted-deepgram-browser.md, "Cold gateway wake"; the same record lists the waking text in a real panel as not verified. Warm gateway at the no-code Start: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Not verified". 90 s: apps/captions/tests/gateway-wake.test.ts ("never waking": unreachable after 90–98 s). -->

## Checked on the hosted service

On 2026-12-04, in a new Chrome 159 profile on macOS, the judge build of Captions ran on the hosted demo page against the hosted caption service with Deepgram ([record](docs/verification/2026-12-04-hosted-public-demo-browser.md)). The video carried the project owner's narration, released under CC0 ([content rights](apps/demo/CONTENT-RIGHTS.md)). No access code was entered: after consent and Start, the extension got its own temporary access and reached "Active" in 1.22 s. The narration produced 37 final captions with a word error rate of 15.0 % (21 errors in 140 words). Finals appeared 0.55 s (median) after their speech, measured on the 25 finals that could be matched to speech times. **Recover missed moment** moved focus to the missed moment, and Stop released the capture. A script drove the browser; no person used it.

<!-- Chrome 159, 1.22 s, 37, 15.0 %, 21, 140, 0.55 s (p50), 25 of 37 matched: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Scope and environment" and "Results". CC0: apps/demo/CONTENT-RIGHTS.md, lesson-narrated.webm (commits ff5c3cb, e27b269). -->

## Privacy and processing

- **Captions** captures tab audio only after you tick the consent checkbox and choose **Start captions**, and stops when you choose **Stop captions**.
- The audio goes through the project gateway (the caption service, hosted on Render) to Deepgram (model `nova-3`) for speech recognition. Deepgram processes it under its own data-handling terms. The gateway forwards audio and discards it; it stores no raw audio and no transcripts, and its logs hold only codes and counts.
- Transcripts, bookmarks and preferences stay in your browser, in each app's own IndexedDB database. Captions keeps only a short-lived demo credential for the browser session, and the judge build asks for it only after you choose Start.
- When the Captions panel opens it sends one `GET /health` request with no user data to the caption service, so a sleeping service starts waking. Reconnects of the panel do not repeat it.
- Local and staging builds use a fake provider that returns **sample captions** and does not recognize speech. The panel says so.
- **Reader** reads a page only after you choose its toolbar button, and extraction, cleaning and storage happen in your browser. It picks on-device voices by itself; network voices offered by the browser are labelled and are used only if you choose one.

<!-- nova-3: render.yaml sets SPEECH_PROVIDER=deepgram and no DEEPGRAM_MODEL; default in apps/speech-gateway/src/providers/deepgram/deepgram-provider.ts; docs/verification/2026-12-03-deepgram-local.md. Gateway storage and logs: apps/speech-gateway/README.md. -->

## Known limitations

- All judges share one public demo allowance on the hosted service: one caption stream at a time and 36,000 s (10 hours) of audio in total. The caption service counts this in memory, so the count starts again whenever the free instance restarts. If another judge is captioning, the judge build asks you to try again later; a stream lasts at most 15 minutes. When the audio allowance is used up, the panel says so. Neither limit message has been seen in a browser yet.
- Each caption stream is limited to 15 minutes. Start again to continue.
- The free instance sleeps after 15 minutes without traffic and needs time to wake (see [First run](#first-run-the-caption-service-may-be-asleep)).
- Desktop Chrome only. Edge is intended but has not been tried (see below). Mobile browsers, Safari and Firefox are out of scope. English speech and English interface only.
- Recognition accuracy has been measured on one recording of one speaker, the project owner, in one room. Through the browser and the hosted service, the word error rate was 15.0 %; the same file sent straight to a local gateway scored 9.3 %, and the cause of the difference is not known ([hosted run](docs/verification/2026-12-04-hosted-public-demo-browser.md), [direct run](docs/verification/2026-12-04-deepgram-human-voice.md)). Deepgram hears "refraction" as "reflection" in this recording, so some captions say the opposite of the lesson. Other voices, microphones and rooms have not been tried.
- Video-time links work only for the video on the demo page.
- Reader limitations (lists, tables, iframes, speech pause) are listed in [apps/reader/README.md](apps/reader/README.md).

<!-- Shared allowance: render.yaml SPEECH_GATEWAY_PUBLIC_DEMO=true (one "public-demo" grant for every judge-build user, apps/speech-gateway/src/auth/create-access.ts), SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS=1, SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS=1, SPEECH_GATEWAY_GRANT_AUDIO_SECONDS=36000; in memory and reset on restart: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Gateway probes", and apps/speech-gateway/README.md "Restart semantics". Shared concurrency and quota tested in apps/speech-gateway/tests/access.test.ts "public demo grant". Message wording: apps/captions/src/captions/session-view.ts (concurrency_limit, quota_exhausted) and apps/captions/src/captions/captions-app.tsx (public demo quota_exhausted); two parallel streams are not verified in a browser. 15 minutes per stream: render.yaml SPEECH_GATEWAY_MAX_SESSION_SECONDS=900, checked by apps/speech-gateway/tests/units.test.ts "render.yaml judging profile". 15 minutes sleep: docs/deployment/render.md. 15.0 %: docs/verification/2026-12-04-hosted-public-demo-browser.md. 9.3 %, one speaker, one room, refraction/reflection: docs/verification/2026-12-04-deepgram-human-voice.md (also in the hosted record's Result). -->

## Not yet verified

- Screen readers (VoiceOver, NVDA) on this build.
- Windows and Edge. The recorded browser runs used Google Chrome 158 and 159 on macOS.
- Listening to the captured tab audio and Reader's speech output. A scripted hosted run loaded both extensions from the Release ZIP contents and verified export, import, resume focus and a speech-controller state change ([record](docs/verification/2026-12-04-release-zip-hosted-smoke.md)).
- A Start on a sleeping caption service with the no-code flow, and the "Starting the caption service…" text in a real panel.
- Video-time links with Deepgram captions on the hosted service. Links were checked with sample captions on 2026-12-02; export with Deepgram captions passed in the [Release ZIP hosted smoke](docs/verification/2026-12-04-release-zip-hosted-smoke.md).
- Two judges captioning at the same time (the hosted service allows one stream).
- Chrome's own zoom setting (200 % and 400 % were checked only by viewport emulation), and listening to the captured tab audio and Reader's speech output.
- Testing with learners who have low vision or hearing loss. None has taken place yet.

<!-- Chrome 158: docs/verification/2026-11-24-task14.md. Chrome 159: docs/verification/2026-12-02-hosted-staging-smoke.md and both 2026-12-04 hosted records. Release ZIP, cold no-code Start, two parallel streams, screen readers, Windows, Edge: docs/verification/2026-12-04-hosted-public-demo-browser.md, "Not verified". Waking text: docs/verification/2026-12-04-hosted-deepgram-browser.md, "Not verified". Video-time links with sample captions: docs/verification/2026-12-02-hosted-staging-smoke.md. Export: docs/verification/2026-11-24-task14.md. One stream: render.yaml. Zoom emulation (200 %, 400 %): docs/verification/2026-11-24-task14.md. -->

## More documentation

- [docs/skeleton.md](docs/skeleton.md): shared contracts and how to add a third app.
- [docs/kiro.md](docs/kiro.md): how Kiro specs and steering drove the work.
- [docs/development.md](docs/development.md): local setup, commands, quality gate, CI and judge build preparation.
- [docs/judging/deployment.md](docs/judging/deployment.md): the hosted judge deployment.
- Verification records in [docs/verification/](docs/verification/).
- Specs in [`.kiro/specs/`](.kiro/specs/) and steering in [`.kiro/steering/`](.kiro/steering/).

## License

MIT, see [LICENSE](LICENSE). Rights for the demo content are in [apps/demo/CONTENT-RIGHTS.md](apps/demo/CONTENT-RIGHTS.md).
