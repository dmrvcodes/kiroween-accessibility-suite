# Captions

Independently installable browser extension for user-initiated tab-audio capture, live captions and searchable transcripts.

Implementation is driven by `.kiro/specs/captions/`. Audio capture must begin from an explicit user gesture and must visibly stop when the user ends the session.

## Current implementation

- Captures the selected tab's audio and keeps it audible.
- Streams bounded, in-memory PCM16 mono frames to the **speech gateway** (`apps/speech-gateway`). Local builds default to its deterministic fake provider, which returns scripted sample captions. The Deepgram adapter exists but has not been run against the live service.
- **Caption access (Task 6).** The user enters an invited access code once in the side panel. The service worker exchanges it at the gateway (`POST /v1/session-credentials`), validates the reply with Zod, and keeps only the short-lived credential and its expiry in `chrome.storage.session`. The access code is not stored anywhere. Start is refused (`credential_required`) until a credential exists; when it expires or the gateway rejects it, the panel asks for the code again. Gateway refusals (`unauthorized`, `quota_exhausted`, `concurrency_limit`, `server_busy`) are shown as distinct, actionable messages.
- **Caption service wake (Task 15.c).** The hosted gateway sleeps after 15 minutes without traffic and takes about 30–120 s to start. Before **Unlock captions** sends the code, and before **Start captions** requests tab capture, the service worker checks `GET /health` (3 s). If that check fails, the panel shows "Starting the caption service. This can take up to a minute." and Captions repeats an 8 s check with a 2 s pause, for at most 90 s. The typed code stays in the field, and Stop ends the wait at once. If the service does not answer in time, Unlock asks the user to wait a minute and unlock again, and Start ends with the connection message; nothing retries without a new activation. Start requests the tab-capture stream ID only after the service answers, because the ID expires within seconds. User-facing text calls the gateway "the caption service".
- **Side panel (Task 9).** Text status for every session phase, provisional text marked by a visible label, italics and a dashed rule (not announced by default; an opt-in "Announce provisional captions" mode reads it politely at most every 2 s), finals and gaps in a `role="log"`. **Recover missed moment** freezes the finalized captions and gaps of the 45 seconds before activation, counts newer finalized captions and returns only through **Return to live captions**. **Caption display** sets text size, a named colour pair (each ≥ 4.5:1), reduced motion and the announcement mode; these are kept in `chrome.storage.local`. The browser, not the extension, decides whether the side panel opens on the left or right.
- **Saved transcripts, search and bookmarks (Task 11).** The service worker saves each session's finalized captions and explicit gaps (never provisional text or audio) in the Captions IndexedDB database `kiroween-captions`, at most 1 s after a caption becomes final and immediately when the session ends. **Saved transcripts** in the side panel lists active, completed and "ended unexpectedly" sessions; **Open transcript** shows a read-only copy with time ranges. **Search this transcript** finds finalized captions (gaps only on request), in order, with highlighted matches; choosing a result moves focus to that caption. **Bookmark** stores a bookmark with an optional label on a finalized caption only. A failed save is shown as text and does not stop captions.
- **Video time and source navigation (Task 12).** On the controlled demo page only (`apps/demo`, `http://127.0.0.1:5173` or `http://localhost:5173`), Captions follows the one `<video data-captions-demo-media>` element: play, pause, buffering, seeks and speed changes. It never starts, pauses or seeks the video by itself. A finalized caption that falls entirely within one stretch of continuous playback gets a video time, and **Go to 0:12 in video** moves the video there (it keeps playing if it was playing and stays paused if it was paused). Captions that cross a pause, seek or speed change, or that started before Captions began following the video, show a disabled control with the reason. **Recover missed moment** offers **Go to first mapped caption at m:ss in video**. In an opened transcript of the live session, captions and search results offer the same action. Saved captions with a video time keep that time as their source (`sourceType: "media"`); other captions keep the capture time. Navigation works only while the session is capturing the demo page.
- **Export to Reader (Task 13).** **Export transcript to Reader** (live section), **Export selected moment to Reader** (recovery view) and **Export to Reader** (opened saved transcript) save a `captions-<date>-<title>.kiro.json` file in the shared transfer format. It holds finalized captions, gaps, their source URL and time ranges, and the bookmarks of those captions; from the recovery view it also names the selected caption as the resume point. Provisional text, credentials, the access code, audio and Captions display preferences are never included. Files over 5 MB (Reader's import limit) are refused. The file is saved with a download link from the side panel, so no `downloads` permission is needed. In Reader choose **Import Captions transcript**.
- Audio is never written to disk or logged.
- The gateway WebSocket contract is shared with the gateway through `@accessibility/core/speech-protocol`.

## Permissions

| Permission   | Why it is needed |
|--------------|------------------|
| `activeTab`  | Clicking the toolbar button invokes the extension on the current tab. Chrome requires this invocation before `tabCapture` can capture that tab. No host permissions are requested. |
| `tabCapture` | Gets a media stream ID for the selected tab's audio (`tabCapture.getMediaStreamId`). |
| `offscreen`  | Creates the hidden document that owns the `MediaStream`, the `AudioContext` that keeps the tab audible, and the gateway WebSocket. |
| `sidePanel`  | Shows the Captions interface. |
| `scripting`  | Injects the demo-page media observer (`entrypoints/media-observer.content.ts`) into the captured tab, and only when that tab is on the controlled demo origin (`src/media/demo-origin.ts`). The script is registered at runtime, so the manifest has no content script and no host permission for the demo page; the activeTab grant from the toolbar click authorizes the injection. A static content script for the demo origin would need a standing host permission instead. |
| `storage`    | Keeps the short-lived stream credential in `storage.session` (held in memory and cleared when the browser quits; not readable by content scripts). The access code is never stored. Caption display preferences (size, colours, reduced motion, announcement mode; no transcript text) are kept in `storage.local` so they survive a browser restart, together with the ID of the transcript being captured (no text), so a transcript left behind by a browser or extension restart is labelled "ended unexpectedly". Transcripts and bookmarks themselves are in IndexedDB, which needs no permission. |
| Host permission for the configured gateway origin | Allows cross-origin requests from extension pages to the health check, the credential endpoint and the WebSocket. When the side panel opens, Captions sends one GET /health to the caption service (no user data) so a sleeping hosted service starts waking. It ignores the reply and sends at most one such request per minute. Reconnects after Chrome stops the idle service worker (about every 30 s while the panel stays open) do not send it, so an open panel does not keep the service awake. The development manifest uses `http://127.0.0.1:8787/*`; judge builds derive the permission from `WXT_GATEWAY_BASE_URL` and require HTTPS. |

## Run locally

```sh
pnpm --silent --filter @accessibility/speech-gateway hash-code --generate > /tmp/code-hash   # prints a demo access code to the terminal
SPEECH_GATEWAY_ACCESS_CODE_HASHES="$(cat /tmp/code-hash)" pnpm dev:gateway   # http/ws://127.0.0.1:8787, fake provider
pnpm --filter @accessibility/captions build  # output: apps/captions/.output/chrome-mv3
```

In Chrome or Edge, open `chrome://extensions` (Edge: `edge://extensions`), enable Developer mode, choose **Load unpacked** and select `apps/captions/.output/chrome-mv3`.

## Hosted staging build

Use this build after the Render staging services are live. Copy `.env.staging.example` to `.env.staging.local`, set the deployed HTTPS gateway and demo origins, and keep `WXT_SPEECH_PROVIDER=fake`:

```sh
pnpm build:staging
pnpm package:staging
```

Staging embeds the stable hosted extension ID but returns sample captions only. It exercises the remote HTTPS/WSS, grant, capture, transcript, recovery and Reader handoff path without a Deepgram key. See [`docs/deployment/render.md`](../../docs/deployment/render.md).

### Hosted staging checklist status (2026-12-01)

- Pass: the fourth retest loaded only the staging output in isolated Chrome 159 with stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, the documented permissions, only the hosted gateway host permission and one running service worker. The extension card reported zero manifest/runtime errors or warnings at startup and at the end.
- The strict-mode lifecycle fix passed on first open, same-tab reopen and a second safe tab. The normal locked access state was already present by the first observations at 130 ms, 99 ms and 65 ms, and was confirmed by 154 ms, 112 ms and 78 ms respectively. Every view stayed locked beyond 5.6 seconds with the access field and **Unlock captions** available.
- Each opening created two sender-valid ports with one expected StrictMode cleanup disconnect, zero sender rejects and zero delayed reconnects. Fixed initialization diagnostics, other extension errors, warnings and uncaught exceptions were all zero. Late first-port work did not change the current view.
- Keyboard order passed from the `h1` to **Access code** to **Unlock captions** without entry or submission. Emulated 200% (`180/180`) and 400% (`90/90`) widths had no horizontal overflow.
- Safety counts passed: zero credential/access-code storage keys, offscreen contexts/targets, capture entries, active captures, WebSocket creations and hosted requests. No access code, stored value or secret file was read.
- Cleanup passed: Chrome stopped, the approved isolated profile and temporary harness were removed, and no product source, package, deployment, hosted configuration or push was created.

Task 15 remains in progress. On 2026-12-02, read-only preflight confirmed the public staging target, fake provider, stable extension allowlist, one future-dated saved grant matching the approved ignored plaintext, the expected live commit and no active deployment. Exactly one authorized Render `deploy_only` request applied the saved grant through the last successful build without rebuilding or clearing the cache. The deployment reached `live` on the same commit. Post-deployment health returned HTTP 200 with `status=ok`, service `speech-gateway`, protocol version 1 and provider `fake`.

Exactly one direct credential request then used the stable extension Origin and approved rotated plaintext. It returned HTTP 201 with a valid success schema, a present short-lived credential and future expiry. The credential was discarded immediately. Render recorded exactly one safe `issued` outcome and no rejected exchange in the deployment window. Postchecks confirmed one configured grant, grants authorizer, fake provider, the exact stable allowlist and an unchanged live commit. No WSS connection or capture was attempted.

Google Chrome 159.0.8154.33 now waits at `chrome://extensions/` with isolated profile `/tmp/kiroween-captions-grant-ui.tCOBQv`. The launch used no extension-load/debugging flag, profile inspection found zero unpacked extension settings and no load mechanism was invoked. The full hosted WSS/capture, provisional-to-final captions, audio destination graph, recovery, navigation, panel reopen, Stop, export and restart-persistence checks remain pending the UI phase. Fake-provider staging also does not satisfy the separate judge/Deepgram, Edge and production-package requirements. See the redacted evidence report: [`docs/verification/2026-12-01-hosted-staging-smoke.md`](../../docs/verification/2026-12-01-hosted-staging-smoke.md).

## Judge build

Copy `.env.judge.example` to `.env.judge.local` and replace the placeholder values with the deployed HTTPS gateway and demo origins. Set `WXT_SPEECH_PROVIDER=deepgram`, then run from the monorepo root:

```sh
pnpm --filter @accessibility/captions build:judge
pnpm --filter @accessibility/captions zip:judge
```

The judge mode fails closed if either origin is missing, is not HTTPS, contains a path or credentials, or if the configured provider is not Deepgram. It embeds a stable public manifest key for the direct-install extension ID `glhfgejoljbmglaffgpjhgkpgpmenimc`; configure the production gateway to allow only that ID. The key is for direct judge installs, not Chrome Web Store signing. `WXT_*` values are public build configuration; never put the Deepgram key, access code, code hash or credential secret in them.

To publish the controlled demo, build `apps/demo` and deploy its `dist/` directory to the same origin used by `WXT_DEMO_MEDIA_ORIGIN`. To configure the speech service and judge access grant, follow [`apps/speech-gateway/README.md`](../speech-gateway/README.md) and [`docs/judging/deployment.md`](../../docs/judging/deployment.md).

## Runtime ownership

- **Service worker** (`entrypoints/background.ts`, `src/session/session-coordinator.ts`): the only component that accepts Start/Stop, creates session IDs and holds session state. `src/access/` (also in the service worker) exchanges the access code and owns the stored credential.
- **Offscreen document** (`entrypoints/offscreen/`, `src/offscreen/`): owns the media tracks, `AudioContext`, PCM16 `AudioWorklet`, bounded in-memory audio queue, heartbeat timer and WebSocket for one session. It releases them in a fixed order: queued PCM, worklet/audio graph, tracks, context, then socket.
- **Side panel** (`entrypoints/sidepanel/`, `src/captions/`): a view that renders snapshots and sends intents. Closing it does not affect capture.
- **Demo-page media observer** (`entrypoints/media-observer.content.ts`, `src/media/`): injected only into a captured demo tab; it reports media state changes over one port and sets `currentTime` only when the user chooses a navigation action. The service worker (`src/background/media-bridge.ts`) owns its lifecycle and releases it when the session ends.

## Manual verification checklist

Run with the local gateway started (`pnpm dev:gateway`) and the extension loaded in a clean profile.

0. **Caption access.** In the side panel, enter the demo access code under **Caption access** and choose **Unlock captions**. The status reads "Caption access is active until …", the field disappears, and focus moves to the consent checkbox. A wrong code shows "That access code was not accepted…" linked to the field. Choosing Start before unlocking moves focus to the access-code field with an explanation.
1. **Start from a user gesture.** Open a web page with speech audio (for example `apps/demo`). Click the Captions toolbar button. The side panel opens. Select the consent checkbox and choose **Start captions**. Status reads "Active". Chrome shows its tab-capture indicator.
2. **Audio stays audible.** The tab's audio keeps playing through speakers or headphones while status is Active.
3. **Interim then final.** "Provisional:" text appears (italic, dashed border) and is then replaced by an entry in **Final captions**.
4. **Stop releases everything.** Choose **Stop captions**. Status reads "Stopped". The tab-capture indicator disappears. The gateway logs `stream ended` with `"end":"client_stop"`. In `chrome://extensions` > Captions > "Inspect views", no offscreen document remains.
5. **Repeated Stop is safe.** Activate Stop several times quickly, during startup and after stopping. No error appears and the status stays consistent.
6. **Denial is recoverable.** Open the side panel on one tab, switch to a different tab without clicking the toolbar button, and choose Start. An error explains how to fix it. Click the toolbar button on that tab and start again; it works. Do not use browser-internal pages as the product demo: on 2026-11-20, an unverified CDP-driven run reported that Chrome allowed capture on `chrome://settings` and `chrome://version`. The MVP intentionally keeps the narrow `activeTab` permission rather than adding broad `tabs` URL access solely to block a page type that has no demo value.
7. **Socket failure.** Stop the gateway and choose Start. Status reads "Starting the caption service. This can take up to a minute." for up to 90 seconds, then the connection error appears. No tab-capture indicator appears, because the stream ID is requested only after the service answers. Choosing Stop during the wait ends it at once.
8. **External end.** While active, close the captured tab. The panel reports that the captured tab was closed.
9. **Keyboard only.** Tab reaches the checkbox, Start and Stop in order. Space and Enter activate them. Focus stays on the activated button while status and captions change. The focus outline is visible.
10. **Screen reader (VoiceOver and NVDA).** Status changes are announced politely. Each newly finalized caption is announced once. Provisional revisions are not announced. Errors are announced when they appear.
11. **Panel reopen.** While active, close and reopen the side panel. It shows "Active" and the current captions.
12. **Saved transcript after restart.** Capture a few finals, choose Stop, quit and reopen the browser (or reload the extension), open the side panel and choose **Open transcript** on the session. The finals and gaps appear in order with time ranges. Search for a word from a final caption: the result count is announced, the match is highlighted, and choosing the result moves focus to that caption. Bookmark it with a label, restart again and check that the bookmark is still shown. Restarting the browser *during* capture lists the session as "Ended unexpectedly" and keeps the captions saved up to about one second before the restart.
13. **Video time (demo page).** Run `pnpm dev:demo`, open `http://127.0.0.1:5173/`, click the toolbar button there and start captions. Play the video. Final captions show **Go to m:ss in video**; choosing it moves the video to that time (the on-screen clock shows it) without starting or pausing it, and focus stays on the button. Pause the video across a caption, seek, and change speed: the captions that cross those changes show a disabled control with the reason. Navigate the page away: the controls report that the demo page was closed or changed. On any other page, no video controls appear.

14. **Export to Reader.** During a session choose **Recover missed moment**, select a caption and choose **Export selected moment to Reader**. A `.kiro.json` file is downloaded and the status says that Reader will offer to continue from the selected caption. In Reader choose **Import Captions transcript**, pick the file and check that captions and gaps appear in order with recording or video times, the bookmarks are listed and **Continue from m:ss** moves to the selected caption. Repeat with **Export to Reader** on a saved transcript after a restart.

### Automated browser run (2026-11-24)

Google Chrome 158.0.8127.37, macOS 26.6.2 (arm64), fresh temporary profile, current builds, `apps/speech-gateway` with the fake provider, demo page. Run with `pnpm build && pnpm test:e2e` (scenario) and `pnpm --filter @accessibility/e2e soak` (20 minutes). The browser is driven over CDP: extensions loaded with `Extensions.loadUnpacked`, the toolbar action with `Extensions.triggerAction` (not a physical click), keys as CDP key events, video play/pause/seek by page script. Full method, numbers and caveats: [docs/verification/2026-11-24-task14.md](../../docs/verification/2026-11-24-task14.md); raw evidence in [docs/verification/2026-11-24-e2e/](../../docs/verification/2026-11-24-e2e/) and [the soak file](../../docs/verification/2026-11-24-captions-soak.json).

| Item | Result |
|------|--------|
| 0 Caption access | Pass (code typed, Enter). Open finding: focus falls to `<body>` after unlocking. |
| 1 Start from a user gesture | Pass with the CDP action; `getCapturedTabs()` → `active`. Tab-capture indicator not inspected. |
| 2 Audio stays audible | Not heard. Offscreen `AudioContext` `running`, 48 kHz, 2-channel destination. |
| 3 Interim then final | Pass: provisional (italic) 0.9 s, first final 2.8 s after Start. |
| 4 Stop releases everything | Pass: capture stopped and no offscreen document within 2–33 ms; after 20 minutes 138–182 ms; gateway `client_stop`. |
| 5 Repeated Stop, 6 denial, 7 socket failure, 8 tab closed, 11 panel reopen | Not run in this pass. |
| 9 Keyboard only | Pass inside the side panel for the whole scenario (Tab/Shift+Tab, Enter, Space, arrows). Toolbar access by keyboard not tested. |
| 10 Screen reader | **Not verified.** Manual steps in the verification document. |
| 12 Saved transcript after restart | Pass: search, result focus, bookmark, browser restart on the same profile, bookmark still shown. |
| 13 Video time | Pass: navigation from live log and recovery; pause/seek disable affected captions with reasons. |
| 14 Export to Reader | Pass: download captured, imported in Reader, Continue from moves to the selected caption. |
| Reconnect and gap | Pass for one 6 s stall and drop: Reconnecting, Active, one visible gap. |
| Missed-moment recovery (C-13) | Pass: window frozen, newer count rose 0 → 3, content moved ≤ 0.25 px, focus kept, Return restores focus. |
| axe-core (real browser) | 0 violations: stopped, active, recovery, saved transcript. |
| 200 % / 400 % zoom (emulated) | No horizontal scrolling after fix `2fe44c1`; at 400 % (90 CSS px) words break mid-word. |
| 20-minute soak | 1,200 s, 599 finals, 0 duplicates, 0 gaps, 0 reconnects. A first attempt lost the side panel connection after 720 s (cause unknown). |
| Edge | **Not verified** (not installed). |

### Follow-up work in progress (2026-11-26)

- The access-success flow now requests focus on the next required action (the consent checkbox). This has not yet been checked in a real browser or with a screen reader.
- Chrome CI detected horizontal scrolling at 400% with `overflow-wrap: break-word`; `overflow-wrap: anywhere` is restored so narrow containers can shrink their min-content width while ordinary text still wraps at word boundaries. The updated 200%/400% browser emulation must pass before release; manual zoom and screen-reader checks remain open.
- A `judge` build mode now accepts public gateway/demo origins and requires Deepgram. The live provider, deployment, and remote judge build remain unverified.

### Earlier browser run (2026-11-20)

> **Evidence status:** this run used the retired Task 1 in-app fake gateway and the superseded `MediaRecorder` path, not the current PCM16 pipeline and `apps/speech-gateway`. The results in this table and paragraph are as reported in commit 8772318. No evidence artifacts (screenshots, logs, scripts or recordings) were retained in the repository, so they cannot be reproduced from recorded evidence. They are **not independently verified**.

2026-11-20, Google Chrome 157.0.8103.79, macOS 26.6.2 (arm64), fresh temporary profile, unpacked build, local fake gateway, temporary 440 Hz tone page. The browser was driven over the Chrome DevTools Protocol. The toolbar action was invoked with `Extensions.triggerAction`, not a physical click, and keys were trusted CDP key events sent to the side panel. Full evidence and caveats are in the Task 1 implementation notes in `.kiro/specs/captions/tasks.md`.

| Item | Result |
|------|--------|
| 1 Start from a user gesture | Reported pass — not independently verified (action via CDP). Tab-capture indicator not inspected visually; `tabCapture.getCapturedTabs()` reported `active`. |
| 2 Audio stays audible | Reported pass — not independently verified. Reported as heard at the machine — unverified; tone level reported as measured in the offscreen audio graph. |
| 3 Interim then final | Reported pass — not independently verified. |
| 4 Stop releases everything | Reported pass — not independently verified. Gateway reported as logging `connection closed (1000)`; no offscreen document remained. |
| 5 Repeated Stop | Reported pass — not independently verified, including one Stop during startup. |
| 6 Denial is recoverable | Reported pass — not independently verified for a tab without invocation. Browser-internal-page behavior is intentionally not a demo acceptance criterion; see check 6. |
| 7 Socket failure | Reported pass — not independently verified. Restarting the gateway and choosing Start again recovered. |
| 8 External end (tab closed) | Reported pass — not independently verified. |
| 9 Keyboard only | Reported pass — not independently verified (inside the side panel). Keyboard access to the toolbar action and panel focus switching not tested. |
| 10 Screen reader | **Not verified.** |
| 11 Panel reopen | Reported pass — not independently verified (panel closed with `chrome.sidePanel.close()`). |
| 200% zoom | Reported pass — not independently verified. No horizontal scrolling at 180 CSS px; focus outline visible. |
| Edge, 400% zoom, axe-core, service-worker restart | **Not verified.** |
