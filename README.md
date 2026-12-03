# Kiroween Accessibility Suite

Two Chrome extensions for learners who miss part of a web lesson. **Captions** is for deaf and hard-of-hearing learners: it turns the audio of the tab you choose into live captions, keeps a searchable transcript in your browser, and lets you look back at the last 45 seconds of finalized captions while the live captions keep running. **Reader** is for learners who need text-to-speech and control over layout: it turns a lesson page into a clean reading view with adjustable text size, spacing, line length and theme, and reads it aloud block by block. A Captions transcript can be exported and opened in Reader at the moment you selected.

<!-- 45 seconds: .kiro/specs/captions/requirements.md C-13 -->

Kiroween 2026 submission, category Skeleton Crew.

## Two extensions, one foundation

- **Captions** ([`apps/captions`](apps/captions/README.md)): tab-audio capture, live and provisional captions, saved transcripts with search and bookmarks, **Recover missed moment**, video-time links on the demo page, export to Reader.
- **Reader** ([`apps/reader`](apps/reader/README.md)): safe article or selection extraction, reading preferences, table of contents, search, bookmarks, read aloud, import of Captions transcripts.

Each extension installs on its own. Neither imports code from the other. Both are built on the same packages: [`packages/core`](packages/core) (the accessible document model, transfer bundle, search, bookmarks, preferences and the speech protocol), [`packages/browser`](packages/browser) (per-app IndexedDB storage) and [`packages/ui`](packages/ui) (accessible React primitives and design tokens). Captions also uses the speech gateway in [`apps/speech-gateway`](apps/speech-gateway/README.md). See [docs/skeleton.md](docs/skeleton.md) for the architecture and how a third app would plug in.

## Install

1. Download the Captions and Reader ZIP files from the GitHub Release: [RELEASE_URL](RELEASE_URL).
2. Unzip each file.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select each unzipped folder.
4. Open the demo lesson: <https://kiroween-accessibility-demo.onrender.com/> (video for Captions) and <https://kiroween-accessibility-demo.onrender.com/article.html> (article for Reader).
5. The Captions access code is in the Devpost **Testing instructions** (private field for judges).

Captions requires Chrome 116 or later.

<!-- 116: minimum_chrome_version in apps/captions/wxt.config.ts; checked in the staging build notes of .kiro/specs/captions/tasks.md (2026-12-01). -->

## First run: the caption service may be asleep

The hosted caption service runs on a free Render instance that goes to sleep after 15 minutes without traffic ([Render setup](docs/deployment/render.md)). Opening the Captions panel sends one request that starts waking it. In the hosted test on 2026-12-02, run while the service still used sample captions, it answered 13–18 s after a cold start (17.4 s and 17.8 s after a panel opened, 13.2 s after Start) ([hosted smoke](docs/verification/2026-12-02-hosted-staging-smoke.md)).

If you choose **Unlock captions** or **Start captions** while the service is still waking, Captions keeps checking for up to 90 s, shows "Starting the caption service. This can take up to a minute." and keeps the code you typed in the field. This waiting text is covered by automated tests ([`apps/captions/tests/captions-app.test.tsx`](apps/captions/tests/captions-app.test.tsx), [`apps/captions/tests/gateway-wake.test.ts`](apps/captions/tests/gateway-wake.test.ts)) but has not yet been seen in a hosted browser run. If the service still does not answer, wait a minute and choose the same button again.

<!-- 15 minutes: docs/deployment/render.md (Render free plan). 13–18 s, 17.4 s, 17.8 s, 13.2 s: docs/verification/2026-12-02-hosted-staging-smoke.md. 90 s: apps/captions/tests/gateway-wake.test.ts ("never waking": unreachable after 90–98 s). -->

## Privacy and processing

- **Captions** captures tab audio only after you tick the consent checkbox and choose **Start captions**, and stops when you choose **Stop captions**.
- The audio goes through the project gateway (the caption service, hosted on Render) to Deepgram (model `nova-3`) for speech recognition. Deepgram processes it under its own data-handling terms. The gateway forwards audio and discards it; it stores no raw audio and no transcripts, and its logs hold only codes and counts.
- Transcripts, bookmarks and preferences stay in your browser, in each app's own IndexedDB database. The access code is never stored; Captions keeps only a short-lived credential for the browser session.
- When the Captions panel opens it sends one `GET /health` request with no user data to the caption service, so a sleeping service starts waking. Reconnects of the panel do not repeat it.
- Local and staging builds use a fake provider that returns **sample captions** and does not recognize speech. The panel says so.
- **Reader** reads a page only after you choose its toolbar button, and extraction, cleaning and storage happen in your browser. It picks on-device voices by itself; network voices offered by the browser are labelled and are used only if you choose one.

<!-- nova-3: render.yaml sets SPEECH_PROVIDER=deepgram and no DEEPGRAM_MODEL; default in apps/speech-gateway/src/providers/deepgram/deepgram-provider.ts; docs/verification/2026-12-03-deepgram-local.md. Gateway storage and logs: apps/speech-gateway/README.md. -->

## Known limitations

- One caption stream at a time on the hosted service. While another session is captioning with the same access code, Start is refused with a message that says so.
- Each caption stream is limited to 15 minutes. Start again to continue.
- Desktop Chrome only. Edge is intended but has not been tried (see below). Mobile browsers, Safari and Firefox are out of scope. English speech and English interface only.
- Recognition accuracy has been measured once, on one synthetic narration (macOS text-to-speech, 54 s, 140 words): word error rate 0.7 % through a local gateway, without the browser ([Deepgram run](docs/verification/2026-12-03-deepgram-local.md)). A human voice in a normal room will likely score lower.
- The video currently on the demo page has a test tone instead of speech ([content rights](apps/demo/CONTENT-RIGHTS.md)), so Deepgram has no words to recognize in it.
- Video-time links work only for the video on the demo page.
- Reader limitations (lists, tables, iframes, speech pause) are listed in [apps/reader/README.md](apps/reader/README.md).

<!-- One stream: render.yaml SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS=1 and SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS=1. 15 minutes: render.yaml SPEECH_GATEWAY_MAX_SESSION_SECONDS=900; both checked by apps/speech-gateway/tests/units.test.ts "render.yaml judging profile". 54 s, 140 words, 0.7 %: docs/verification/2026-12-03-deepgram-local.md. -->

## Not yet verified

- Live Deepgram recognition through the browser extension and the hosted caption service. Deepgram has been checked only through a local gateway without the browser; the hosted runs used sample captions.
- The judge build of Captions against the Deepgram profile in [`render.yaml`](render.yaml), from a clean browser profile.
- Screen readers (VoiceOver, NVDA) on this build.
- Windows and Edge. The recorded browser runs used Google Chrome 158 and 159 on macOS.
- Chrome's own zoom setting (200 % and 400 % were checked only by viewport emulation), and listening to the captured tab audio and Reader's speech output.
- Testing with learners who have low vision or hearing loss. None has taken place yet.

<!-- Chrome 158: docs/verification/2026-11-24-task14.md. Chrome 159: docs/verification/2026-12-02-hosted-staging-smoke.md. Zoom emulation: docs/verification/2026-11-24-task14.md. -->

## More documentation

- [docs/skeleton.md](docs/skeleton.md): shared contracts and how to add a third app.
- [docs/kiro.md](docs/kiro.md): how Kiro specs and steering drove the work.
- [docs/development.md](docs/development.md): local setup, commands, quality gate, CI and judge build preparation.
- [docs/judging/deployment.md](docs/judging/deployment.md): the hosted judge deployment.
- Verification records in [docs/verification/](docs/verification/).
- Specs in [`.kiro/specs/`](.kiro/specs/) and steering in [`.kiro/steering/`](.kiro/steering/).

## License

MIT, see [LICENSE](LICENSE). Rights for the demo content are in [apps/demo/CONTENT-RIGHTS.md](apps/demo/CONTENT-RIGHTS.md).
