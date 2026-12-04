# Captions Tasks

- [x] 1. Prove the highest-risk vertical slice
  - Scaffold WXT service worker, offscreen document and side panel entrypoints.
  - From a toolbar user gesture, capture selected-tab audio and preserve audible playback.
  - Stream a short session to a local fake gateway and display fake provisional/final events.
  - Verify Stop closes all media tracks and the socket.
  - Record browser versions, permissions and spike limitations in the implementation notes.
  - _Requirements: C-1, C-2, C-4, C-6_

- [x] 2. Define and validate protocols
  - Add versioned runtime and gateway message schemas.
  - Include session IDs, segment IDs, revisions, sequence numbers and typed terminal reasons.
  - Reject malformed and stale-session messages.
  - _Requirements: C-2, C-3, C-4, C-12_

- [x] 3. Implement capture session state machine
  - Make the service worker the Start/Stop coordinator.
  - Implement requesting, connecting, streaming, reconnecting, stopping, stopped and failed states.
  - Make Stop idempotent and protect all handlers from stale sessions.
  - Add fake-clock transition and cleanup tests.
  - _Requirements: C-1, C-2, C-5_

- [x] 4. Implement bounded audio processing
  - Add an AudioWorklet that emits negotiated PCM16 mono frames with sequence and capture timing.
  - Preserve captured audio playback through the AudioContext destination.
  - Add a bounded in-memory queue and gap creation on overflow.
  - Never persist raw audio.
  - _Requirements: C-2, C-5, C-7, C-12_

- [x] 5. Implement the speech gateway with a fake provider
  - Add health and WebSocket streaming endpoints.
  - Implement protocol negotiation, frame validation, session duration and cleanup.
  - Define the provider adapter and deterministic fake provider for integration tests.
  - Reject invalid origins, unsupported encodings and oversized frames.
  - _Requirements: C-3, C-5, C-12_

- [x] 6. Implement access grants and quotas
  - Exchange a configured demo access code for a short-lived stream credential.
  - Store access codes only as hashes on the gateway.
  - Enforce credential expiry, concurrent streams and audio-duration quota atomically.
  - Release capacity after close, disconnect and timeout.
  - _Requirements: C-3, C-12_

- [x] 7. Integrate the speech provider
  - Implement the first provider adapter behind `SpeechProviderSession`.
  - Negotiate actual sample rate and supported encoding.
  - Normalize provisional, final, error and close events into the gateway protocol.
  - Keep provider credentials and provider-specific payloads server-side.
  - _Requirements: C-3, C-4, C-5, C-12_

- [x] 8. Implement deterministic transcript reduction
  - Replace provisional text only with newer revisions.
  - Finalize each segment once and ignore duplicate or older events.
  - Convert finalized segments and explicit gaps into shared document blocks.
  - Add property-based tests across reordered, duplicated and delayed events.
  - _Requirements: C-4, C-5, C-7_

- [x] 9. Build the accessible side panel
  - Implement disclosure, Start/Stop, textual session state and current captions.
  - Distinguish provisional and final text with semantic text and visual styling.
  - Add caption size, foreground, background and reduced-motion preferences.
  - Keep focus stable and avoid announcing every interim revision.
  - Add Recover missed moment, a 45-second finalized recovery window, newer-result count and an explicit Return to live captions action.
  - _Requirements: C-1, C-6, C-11, C-13_

- [x] 10. Implement reconnect and gap behavior
  - Add bounded backoff, jitter, deadline and cancellation.
  - Replay buffered audio only within the supported window.
  - Insert visible gaps for irrecoverably lost ranges.
  - Preserve finalized transcript and require manual restart after exhaustion.
  - _Requirements: C-5, C-6, C-7_

- [x] 11. Implement local transcript, search and bookmarks
  - Persist finalized caption blocks and gaps in the Captions-specific database.
  - Restore active/completed transcript views after panel or browser restart where possible.
  - Add shared search and finalized-segment bookmarks.
  - Make the recovery-window query deterministic at its activation boundary and include explicit gaps.
  - _Requirements: C-7, C-8, C-11, C-13_

- [x] 12. Implement controlled media time mapping
  - Add a demo HTML5 video with documented content rights.
  - Observe play, pause, seek and rate changes without altering playback.
  - Create mapping epochs and map eligible final segments to media time.
  - Implement keyboard-operable source navigation and disabled explanations.
  - Add property tests for pause, seek and rate-change sequences.
  - Expose recovery-window source navigation only for an eligible first mapped segment.
  - _Requirements: C-9, C-11, C-13_

- [x] 13. Implement export to Reader
  - Export finalized captions, gaps, eligible bookmarks and source data through the shared transfer format.
  - Include the selected finalized recovery segment as the optional portable resume target.
  - Exclude provisional text, credentials and raw audio.
  - Verify the bundle imports successfully in Reader.
  - _Requirements: C-10, C-12, C-13, SF-10_

- [-] 14. Verify measured targets and accessibility
  - Run the 20-minute soak test and collect duplicate, cleanup, latency and memory results.
  - Automate the controlled acceptance scenario in Playwright.
  - Run axe-core and complete keyboard, VoiceOver and NVDA checklists.
  - Document test setup and any missed target honestly.
  - _Requirements: C-1, C-2, C-3, C-4, C-5, C-6, C-7, C-8, C-9, C-10, C-11, C-12, C-13_

- [-] 15. Package Captions and gateway for judging
  - Produce an installable Chrome/Edge build and deploy the gateway with constrained demo grants.
  - Document installation, disclosure, permissions, provider processing and known limitations.
  - Verify the full scenario from a clean browser profile and a fresh grant.
  - 15.a Gateway opening deadline: cancel the configure deadline when `stream.configure` is accepted and bound authorization, slot reservation and provider open by a fixed 12 s opening deadline that ends with `provider_unavailable` (close 1011), releases all reserved capacity and closes a late-opening provider once. Implemented and tested 2026-12-02 (C-5, C-12).
  - 15.b Client timers and copy: set the Captions stream-ready wait to 18 s, above the gateway opening deadline, and update the related startup status and failure text. Implemented and tested 2026-12-02, with the reconnect deadline raised to 30 s and the access code kept in the field until access is ready (C-3, C-5, C-6).
  - 15.c Gateway wake loop: handle a sleeping hosted gateway by telling the user that it is starting and what to do, without requiring the access code again. Implemented and tested 2026-12-02, with a pre-warm health probe when the side panel opens and "caption service" in all user-facing text (C-3).
  - 15.d Judge-ready visual design (design system, Captions panel, demo page; Reader in Reader Task 10): shared light, Kiroween night and high-contrast tokens with class-based buttons, cards, badges, callouts and disclosures in `@accessibility/ui`; a side panel that leads with the session and the caption stage; a styled demo lesson page. Implemented 2026-12-04 with 0 axe violations in local browser screenshots; screen readers, Edge and users not checked (SF-7, C-1, C-6, C-11, C-13).
  - 15.e Compact the active session, keep the provisional-caption stage still, and offer an explicit Copy for Reader action after export. Preserve the downloaded file as fallback. Local typecheck, focused tests and browser handoff passed on 2026-12-04; the rebuilt judge ZIP also passed the hosted Deepgram handoff, axe and reflow smoke (`docs/verification/2026-12-04-ux-handoff.md`). Human screen-reader and user checks remain open (C-6, C-10, C-11, C-13).
  - _Requirements: C-1, C-2, C-3, C-5, C-6, C-9, C-10, C-11, C-12_

## Implementation notes

Add dated notes here when browser spikes, provider behavior or user testing changes the design.

### 2026-11-19 — Task 1 vertical slice

**Status:** implementation and automated checks complete. Partial manual browser verification in Chrome 157 was **reported on 2026-11-20 and is not independently verified** (see "2026-11-20 — Task 1 browser verification" below; no evidence artifacts were retained). Edge and screen readers are still not verified.

**Environment recorded on the development machine**

- OS: macOS 26.6.2 (build 25G83), arm64.
- Chrome: Google Chrome 157.0.8103.79 is installed (`--version`). The extension was **not** loaded or exercised in it.
- Edge: not installed on this machine, so not verified.
- Node v22.22.2, pnpm 12.21.0 (global launcher 10.33.0; see release-gate follow-up), WXT 0.21.5, Vitest 5.1.1, TypeScript 7.0.2.

**Implemented**

- Entrypoints: `background.ts` (session coordinator), `offscreen/` (capture, playback, socket), `sidepanel/` (React view).
- Flow: the toolbar click opens the side panel and grants `activeTab`. The user confirms the disclosure checkbox and chooses Start. The service worker creates a UUID session ID and calls `tabCapture.getMediaStreamId({ targetTabId })`. It creates the offscreen document (reason `USER_MEDIA`), which calls `getUserMedia` and routes the stream to `AudioContext.destination` so the tab stays audible. The offscreen document sends `MediaRecorder` chunks (in memory only) over a WebSocket to the loopback fake gateway (`apps/captions/fake-gateway`, `ws://127.0.0.1:8787/stream`). The gateway answers with a fixed script: two interim revisions and a final for `seg-1`, then one interim and a final for `seg-2`.
- Lifecycle: `stopped → requesting → connecting → streaming → stopping → stopped` with typed terminal reasons (`user_stop`, `tab_closed`, `capture_ended`, `error` with `capture_denied | unsupported_tab | capture_unavailable | socket_failed | startup_failed | cleanup_failed`). The pure reducer ignores events whose session ID is not current. Stop is idempotent at the reducer, coordinator, offscreen controller, tab-audio and socket layers. A Stop during startup aborts the pending gateway connection, and the offscreen document is closed after every stop.
- Release order in the offscreen document: heartbeat timer, recorder, source node, every track, `AudioContext.close()`, then socket. Partial failures are collected and reported as `cleanup_failed`, never swallowed.
- An offscreen heartbeat (20 s) keeps the MV3 service worker alive during quiet sessions. It also lets a restarted coordinator detect and release an orphaned capture.
- Validation: all panel ↔ worker, worker ↔ offscreen and gateway messages are validated with Zod at receipt. Sender ID and extension origin are checked. The fake gateway rejects non-extension web origins, unconfigured audio, malformed configuration and frames over 1 MiB.
- Permissions: `activeTab`, `tabCapture`, `offscreen`, `sidePanel` (reasons in `apps/captions/README.md` and `wxt.config.ts`). The previously declared `storage` was removed because nothing uses it yet. `scripting` is not requested yet.

**Deviations from design (deliberate, for this slice only)**

- Encoding is `MediaRecorder` WebM/Opus chunks, not PCM16 from an AudioWorklet. Task 4 replaces this.
- The gateway is the in-app fake (`apps/captions/fake-gateway`, dependency-free RFC 6455 framing), not `apps/speech-gateway`. Task 5 builds the real gateway.
- The transcript reducer in `src/transcript/live-transcript.ts` is minimal and in-memory. Task 8 adds the property-tested reducer, gaps and blocks.
- Schemas lived in `src/protocol/schemas.ts` without protocol versioning or sequence numbers. Superseded by protocol v1; see "2026-11-20 — Task 2 protocol v1" below.
- The original Task 1 reducer had no separate `failed` phase. Superseded by Task 3 on 2026-11-21.
- `AUDIO_PLAYBACK` is not used as an offscreen reason because Chrome closes such documents after 30 s of silence.

**Automated results (2026-11-19)**

- `pnpm -r --if-present typecheck`: exit 0 (all 7 projects).
- `pnpm -r --if-present test`: exit 0. Captions: 8 files, 51 tests passed (lifecycle transitions, repeated Stop, Stop during startup, stale events/replies, orphan release, interim replacement, finalization, duplicate/older revisions, denial/socket/startup/cleanup failures, tab-audio release, gateway client, fake gateway over a real loopback WebSocket).
- `pnpm -r --if-present build`: exit 0. The Captions manifest contains `action`, `side_panel` and permissions `["activeTab","tabCapture","offscreen","sidePanel"]`.
- `pnpm fake-gateway` starts and listens under Node 22 type stripping.

**Release-gate follow-up (2026-11-19)**

- Toolchain root cause: pnpm's managed copy of `@pnpm/exe@12.21.0` (in `~/Library/pnpm/.tools/`) was installed without running its setup script. Its `pnpm` bin was still the shebang-less placeholder script, so `spawnSync` failed with `ENOEXEC` (`Unknown system error -8`). The native binary `@pnpm/exe.darwin-arm64` was present and reports `12.21.0`. Running the package's own `install.js` linked it into place. No repository file, script or environment variable was changed for this, and `packageManager` remains `pnpm@12.21.0`. This was a fix on the development machine; a fresh machine that installs pnpm 12.21.0 normally is not affected.
- Added `minimum_chrome_version: "116"` (stream ID from the service worker consumed in the offscreen document). Built manifest: `"minimum_chrome_version":"116"`.
- Root commands run exactly as written, with no environment overrides (`pnpm -v` → `12.21.0`):
  - `pnpm typecheck`: exit 0 (7 projects).
  - `pnpm test`: exit 0 (Captions 8 files, 51 tests passed; core and browser have no tests yet).
  - `pnpm build`: exit 0.
- Manual browser verification is still **not verified**; the list below is unchanged.

**Not verified (requires a person in a real browser)**

Superseded on 2026-11-20 by the browser verification below, which lists what remains open. Original list, kept for history:

1. Start from the toolbar gesture, then side panel Start, in Chrome 157 and in Edge.
2. Tab audio remains audible while captured.
3. Interim then final captions render in the panel.
4. Stop removes the tab-capture indicator, closes the offscreen document and the gateway logs the closure.
5. Repeated and mid-startup Stop in the browser.
6. Denial path. Unverified assumption: Start from a tab where the toolbar button was not clicked fails with `capture_denied`. Whether a side panel click alone satisfies Chrome's invocation requirement is unknown and must be observed.
7. `chrome://` page → `unsupported_tab`; gateway down → `socket_failed`; tab close → `tab_closed`.
8. Keyboard-only operation, 200%/400% zoom, axe-core scan.
9. VoiceOver and NVDA announcements: status polite, each final announced once, interim silent, errors via `role="alert"`.
10. Panel close/reopen during an active session (C-2) and service-worker restart behavior.

**Known limitations**

- No real speech recognition; captions are fixed sample text.
- Caption preferences (size, colours, reduced motion toggle) are not implemented. CSS honours `prefers-reduced-motion` only. Task 9 adds them.
- No reconnect or gap states (task 10), no persistence (task 11), no recovery view (C-13, task 9).
- Panel snapshots send the full in-memory transcript on each change. That is acceptable for the short scripted session and will be bounded in task 8/11.

### 2026-11-20 — Task 1 browser verification (Capture Spike)

> **Evidence status:** the results in this section are as reported in commit 8772318. No evidence artifacts (screenshots, logs, scripts or recordings) were retained in the repository, so they cannot be reproduced from recorded evidence. They are **not independently verified**.

**Scope:** verification of the existing spike only. No feature work. No repository code changed, because no defect needing a code fix was observed.

**Environment**

- macOS 26.6.2 (25G83), Apple M2 Pro (arm64), built-in speakers.
- Google Chrome 157.0.8103.79 (`Browser.getVersion`: `Chrome/157.0.8103.79`, revision `6dc9bc3b`). Launched with a fresh temporary `--user-data-dir` (never the everyday profile) and flags `--remote-debugging-pipe --enable-unsafe-extension-debugging --no-first-run --no-default-browser-check --use-mock-keychain --disable-sync --disable-background-networking --disable-component-update --disable-domain-reliability --metrics-recording-only --disable-features=MediaRouter`.
- Extension: `apps/captions/.output/chrome-mv3` from `pnpm --filter @accessibility/captions build`, loaded unpacked with CDP `Extensions.loadUnpacked` (ID `lbegamlcegocegeegklcaebcoobeppjc`). Branded Chrome no longer accepts `--load-extension`.
- Fake gateway: `pnpm --filter @accessibility/captions fake-gateway` on `ws://127.0.0.1:8787/stream`.
- Audio source: a temporary page outside the repository, served from `http://127.0.0.1:8791/`. A trusted click starts a 440 Hz Web Audio oscillator at gain 0.05. The controlled demo page is still Task 12.
- Edge: not installed (`/Applications/Microsoft Edge.app` absent), so **not verified**.

**How the browser was driven (read the results with these caveats)**

- Toolbar action: CDP `Extensions.triggerAction` for the tab. This runs the extension's action for the tab, which opened the side panel and granted activeTab (`tab.url` became readable). It is **not** a physical mouse click on the toolbar icon.
- Keys and clicks: CDP `Input.dispatchKeyEvent` / `Input.dispatchMouseEvent`. These are trusted events delivered to the side panel or page renderer. Reaching the toolbar action and moving focus into the side panel with browser shortcuts (for example F6) was **not** tested.
- Panel close: `chrome.sidePanel.close()` evaluated in the service worker, not the panel's own close button.
- State checks: DOM reads in the side panel; `chrome.tabCapture.getCapturedTabs()`, `chrome.tabs.query()` and `chrome.runtime.getContexts()` evaluated in the service worker; `Runtime.queryObjects` in the offscreen document; `lsof` on port 8787; `pmset -g assertions`; the fake-gateway log.
- An attached CDP session keeps the service worker alive, so this run says nothing about the 20 s heartbeat or service-worker restart.

**Results**

| # | Check | Result | Observed evidence |
|---|-------|--------|-------------------|
| 1 | Toolbar action → side panel → disclosure → Start | Reported pass — not independently verified (action via CDP, see caveats) | Side panel target `sidepanel.html` appeared. Initial status "Stopped"; Start enabled; Stop `aria-disabled="true"`. After the consent checkbox and Start: status "Starting: connecting…" then "Active…" 43 ms later. `getCapturedTabs()` → `status: "active"`. |
| 2 | Captured tab stays audible | Reported pass — not independently verified | Reported as heard at the machine — unverified while capture was active (Chrome mutes the tab's direct output during capture, so the sound came through the extension). Instrumentation: the offscreen `MediaStream` had one live, unmuted audio track. An analyser branch on the `MediaStreamAudioSourceNode` measured RMS 0.0354 with a peak near 440 Hz, which matches the oscillator. The offscreen `AudioContext` was `running` at 48 kHz on the default sink, and `currentTime` advanced. macOS showed a second Chrome "Playing audio" assertion and a "Capturing" assertion, plus coreaudiod `audio-out BuiltInSpeakerDevice`. |
| 3 | Fake interim captions replaced by finals | Reported pass — not independently verified | Panel DOM timeline (ms after Active): +601 "Provisional: Welcome to"; +1002 "…Welcome to today's lesson"; +1403 final 1 added and the provisional text cleared; +1800 "Provisional: These captions come"; +2199 final 2 added and the provisional text cleared. No duplicate finals. |
| 4 | Stop releases capture, socket and offscreen; second Stop harmless | Reported pass — not independently verified | Keyboard Stop: `streaming → stopping → stopped` (`user_stop`) in 6 ms. Afterwards: `getCapturedTabs()` → `stopped`; `getContexts(OFFSCREEN_DOCUMENT)` → `[]` and the offscreen target was destroyed; no ESTABLISHED socket on :8787; the extension's "Playing audio" and "Capturing" assertions were released. Gateway log: `connection closed (1000); audio frames=612 bytes=2962113`. Two more Enter presses on the disabled Stop, plus two raw `session.stop` messages for the old session ID sent on an extra port, produced no snapshot, no error and no state change. Finals stayed visible. |
| 5 | Panel close/reopen preserves the active snapshot | Reported pass — not independently verified | After `sidePanel.close()`, capture stayed `active`, the offscreen document stayed open and the gateway socket stayed ESTABLISHED. Reopening through the action showed "Active", both finals, Start disabled and Stop enabled. The consent checkbox reopened unchecked (panel-local state). |
| 6 | Gateway down → recoverable error | Reported pass — not independently verified | With the gateway stopped, Start went `requesting → connecting → stopping → stopped` in 25 ms with `socket_failed` ("The gateway connection failed."). The `role="alert"` region showed "Captions could not reach the caption gateway, so capture was stopped. Make sure the local gateway is running, then choose Start captions again." Capture was released and no offscreen document remained. After restarting the gateway, Enter on the still-focused Start button returned to Active with captions, and the alert cleared. |
| 7 | Keyboard-only: disclosure, Start, Stop | Reported pass — not independently verified (inside the panel; see caveats) | From `<body>`, Tab → checkbox, Space checks it, Tab → Start, Enter starts; Tab order then continues Start → Stop. Focus stayed on the activated button through every state change. `:focus-visible` matched with a 3px solid `#0b57d0` outline at 2px offset, visible in the 200% screenshot. Shift+Tab worked in reverse. |
| 8 | 200% zoom, quick visual check | Reported pass — not independently verified | Default page zoom set to 200% in the test profile (`chrome://settings`, `settingsPrivate.setDefaultZoom(2)`), then reset to 100%. Side panel: `devicePixelRatio` 4 (2× display), viewport 180 CSS px, `scrollWidth == clientWidth`, no element past the right edge. Screenshots: status, consent, buttons (stacked), finals and the provisional caption all reflow and stay readable. Provisional text keeps its bold "Provisional:" label, italics and dashed rule. |

**Additional paths exercised** (reported in commit 8772318; not independently verified)

- Captured tab closed while Active: info notice "Captions stopped because the captured tab was closed."; capture and offscreen document released; gateway closed with 1000; finals kept.
- Denial path (resolves earlier unverified assumption 6): Start from the panel on a tab where the action was **not** invoked, using a trusted key event, failed with `capture_denied`. No offscreen document or gateway connection was created. A side panel gesture alone does **not** satisfy Chrome's invocation requirement. Invoking the action on that tab, then Start, worked.
- Stop during startup (one run): Enter on Start, Tab, Enter on Stop. Result: `requesting → connecting → stopping (user_stop) → stopped` in 12 ms; the capture entry was `stopped`; the gateway logged no new connection.

**Findings (recorded, not fixed in this task)**

1. **`chrome://` pages were reported as captured (browser observation reported, unverified).** As reported, after `Extensions.triggerAction` on `chrome://version/` and on `chrome://settings/`, Start reached Active and `getCapturedTabs()` listed those tabs as `active`. The expected `unsupported_tab` error ("cannot be captured") did not appear. Cause in our code (checkable in `src/background/chrome-ports.ts`): `getStreamId` checks the scheme only when `tab.url` is defined, but activeTab never exposes `chrome://` URLs (`url` stayed `null`), so that guard cannot fire for browser pages. Chrome then issued a stream ID. Whether a physical toolbar click behaves identically is **not verified**. This is a product decision, not a one-line fix: allow browser pages, or detect and refuse them (which would need the `tabs` permission or another signal). Decide in Task 3. The README checklist item was corrected.
2. Opening the panel leaves focus on `<body>`; the first Tab reaches the consent checkbox. Decide initial focus in Task 9 (moving focus into the panel on a toolbar click may not be wanted).
3. The consent checkbox is panel-local and resets on reopen. No effect while Active (Start is disabled). Revisit with Task 9/11 preferences.
4. A screenshot taken while the Chrome window was not focused showed no focus ring. This is normal Chromium behavior (`:focus` does not match in an unfocused window), not a defect.
5. "Starting: requesting access…" is rarely rendered because `requesting` and `connecting` arrive in the same millisecond.

**Still not verified**

- A physical toolbar click, keyboard access to the toolbar action, and moving focus between page and side panel with browser shortcuts.
- Chrome's tab-strip capture indicator, visually. The API status and the "Capturing" power assertion were used instead.
- `chrome://` behavior with a physical click, and whether to refuse browser pages (finding 1).
- VoiceOver and NVDA announcements (status polite, each final once, interim silent, alerts). No screen reader was run.
- Edge (not installed).
- 400% zoom and an axe-core scan.
- Service-worker restart and orphan release (CDP kept the worker alive).
- A long session (the fake script ends after two finals; the 20-minute soak is Task 14).

**Quality gate after this verification (2026-11-20, pnpm 12.21.0, no environment overrides)**

- `pnpm typecheck`: exit 0 (7 projects).
- `pnpm test`: exit 0. Captions 8 files, 51 tests passed; core 1 file, 4 tests passed; browser has no test files.
- `pnpm build`: exit 0. The Captions manifest is unchanged: `minimum_chrome_version` 116; permissions `activeTab`, `tabCapture`, `offscreen`, `sidePanel`.
- `git diff --check`: exit 0.

### 2026-11-20 — Task 2 protocol v1

**Scope:** versioned, validated message contracts for every Captions boundary (C-2, C-3, C-4, C-12). No lifecycle rework (Task 3), no AudioWorklet/PCM (Task 4), no real gateway, auth, reconnect or persistence. Permissions and manifest unchanged.

**Contract layout**

- `src/protocol/common.ts`: `PROTOCOL_VERSION = 1`, shared schemas (session ID, segment ID, `seq`, time range, transcript event, `CaptionFailure`, `TerminalReason`) and `parseMessage(schema, raw)`, which returns `ok`, or a rejection of `unsupported_version` (a `protocolVersion` is present but is not 1) or `malformed` (anything else). Rejection details contain field paths and issue codes only, never values, so transcript text cannot reach logs.
- `src/protocol/runtime-messages.ts`: side panel, service worker and offscreen document messages.
- `src/protocol/gateway-messages.ts`: WebSocket messages in both directions.
- `src/protocol/sequence-guard.ts`: pure `acceptSequence(state, seq)` plus `createSequenceGuard()` / `createSequenceCounter()`.
- `src/protocol/schemas.ts` was removed; every import now uses the modules above.

**Message catalogue** (every message carries `protocolVersion: 1`)

| Boundary | Messages | `seq` |
|----------|----------|-------|
| Side panel → service worker (port) | `session.start {tabId}`, `session.stop {sessionId}` | none: idempotent intents, Stop is checked against the current session |
| Service worker → side panel (port) | `session.snapshot {snapshot}` | none: each snapshot is a complete state, a port is ordered, and a new port is opened after a worker restart |
| Service worker → offscreen | `offscreen.start {sessionId, streamId, gatewayUrl}`, `offscreen.stop {sessionId}` (`target: "offscreen"`) | none: request/response, keyed by session ID |
| Offscreen → service worker (response) | `{ok: true}` or `{ok: false, failure}` | none |
| Offscreen → service worker | `offscreen.transcript {event}`, `offscreen.heartbeat`, `offscreen.ended {outcome}` (`target: "background"`, `sessionId`) | per session, 0, 1, 2, … assigned by the offscreen controller |
| Offscreen → gateway | `stream.configure {sessionId, encoding, language}`; per chunk an `audio.frame {sessionId, seq, byteLength}` text header followed by exactly one binary message of `byteLength` bytes (max 1 MiB) | audio `seq` 0, 1, 2, … per session |
| Gateway → offscreen | `stream.ready {sessionId}`, `transcript {sessionId, event}`, `stream.end {sessionId \| null, reason}` | per session, 0, 1, 2, … (`stream.ready` is 0) |

Transcript events keep `sessionId`, `segmentId`, `revision`, `text` and a range whose end is not before its start. An envelope whose transcript event names another session is malformed.

**Sequence semantics:** a receiver accepts a message only when its `seq` is greater than the last accepted `seq` of that stream. An equal `seq` is a `duplicate`; a smaller one is `out_of_order`. Gaps are accepted, so one lost runtime message cannot wedge a session, and Task 4 can drop frames and report a transcript gap. The guard state is unchanged on rejection.

**Rejection behavior**

- Service worker, offscreen events: malformed or wrong-version events addressed to `background` are reported and dropped. Events for a non-current session follow the Task 1 stale-session and orphan rules. Duplicate or out-of-order events of the current session are reported and dropped; state, transcript and published snapshots stay unchanged. The guard resets on every Start.
- Service worker, panel commands; side panel, snapshots; offscreen document, commands: rejected messages are reported (field paths only) and dropped. A rejected offscreen command gets no response, so the service worker's `startup_failed` / `cleanup_failed` path applies.
- Gateway client (`gateway-connection.ts`): any rejected gateway message is **never applied and fails the connection closed**. One socket carries one session, so a violation means the stream can no longer be trusted. This covers non-text frames, malformed JSON or shape, another session's ID, duplicate or out-of-order `seq`, a second `stream.ready`, and a transcript before ready. An unsupported version fails with the new code `protocol_mismatch`; everything else with `socket_failed`. A typed `stream.end` maps to `protocol_mismatch` for `unsupported_version` and to `socket_failed` (with the gateway code in the diagnostic) otherwise. Before ready this rejects the start; after ready it reaches `onClosed`, and the offscreen controller ends the session as in Task 1.
- Fake gateway: every violation gets a typed `stream.end` followed by close code 1008 (1009 for `frame_too_large`). This covers malformed JSON or shape, unsupported version, invalid configuration or reconfiguration, audio before configuration, another session's ID, binary audio without a pending header, a size mismatch, a second header before its audio, and a duplicate or decreasing audio `seq`. A missing `protocolVersion` is `malformed_message`, matching `parseMessage`. Broken WebSocket framing still closes with 1002 and no message. The script is unchanged and deterministic: `stream.ready` is seq 0; after the first complete audio frame it sends seg-1 (two interims, then the final) and seg-2 (one interim, then the final) as seq 1–5.

**Terminal reasons:** `TerminalReason` is unchanged (`user_stop`, `tab_closed`, `capture_ended`, `error {failure}`). `CaptionFailureCode` gains `protocol_mismatch`, and the side panel shows "Captions and the caption gateway use different protocol versions, so capture was stopped. Update the extension and the gateway to matching versions, then choose Start captions again." Gateway `stream.end` codes: `unsupported_version`, `malformed_message`, `invalid_configuration`, `not_configured`, `stale_session`, `bad_sequence`, `frame_too_large`.

**Design notes:** the coordinator and offscreen controller work with `OffscreenResult` (no envelope). Only `chrome-ports.ts` and `entrypoints/offscreen/main.ts` add or strip the response envelope. `stream.configure` carries no sample rate yet; Task 4 adds it with PCM16. The fake gateway runs under Node type stripping, so it validates by hand and imports only types. Tests check its constants (`FAKE_PROTOCOL_VERSION`, `FAKE_MAX_MESSAGE_BYTES`) against the extension's constants and check every message it emits against `gatewayServerMessageSchema`.

**Files changed**

- Added: `apps/captions/src/protocol/{common,runtime-messages,gateway-messages,sequence-guard}.ts`, `apps/captions/tests/{runtime-messages,sequence-guard}.test.ts`.
- Removed: `apps/captions/src/protocol/schemas.ts`.
- Updated: `apps/captions/entrypoints/{background.ts,offscreen/main.ts,sidepanel/main.tsx}`, `apps/captions/src/background/chrome-ports.ts`, `apps/captions/src/captions/{captions-app.tsx,panel-connection.ts,session-view.ts}`, `apps/captions/src/offscreen/{gateway-connection,offscreen-controller}.ts`, `apps/captions/src/session/{session-coordinator,session-state}.ts`, `apps/captions/fake-gateway/{fake-session,server}.ts`, `apps/captions/tests/{fake-gateway,gateway-connection,offscreen-controller,session-coordinator,session-view}.test.ts`.
- Documentation: this file. In `apps/captions/README.md` and the Task 1 browser note, the reported browser results are now marked as not independently verified.

**Quality gate (2026-11-20, from the repository root, pnpm 12.21.0, no environment overrides)**

- `pnpm typecheck`: exit 0 (7 projects).
- `pnpm test`: exit 0. Captions 10 files, 92 tests passed, including the real loopback WebSocket test (interim then final, seq 0–5) and a loopback unsupported-version test (`stream.end` then close 1008). Core 1 file, 4 tests passed. Browser has no test files.
- `pnpm build`: exit 0. The Captions manifest is unchanged: permissions `activeTab`, `tabCapture`, `offscreen`, `sidePanel`; `minimum_chrome_version` 116.
- `git diff --check`: exit 0.

**Not verified:** the v1 flow in a real browser. Only automated tests ran for this task.

### 2026-11-21 — Task 3 capture session state machine

**Scope:** deterministic service-worker lifecycle ownership (C-1, C-2, C-5). This closes the 21 November scope after Task 2. It does not add AudioWorklet PCM framing (Task 4), retry/backoff/audio replay or transcript gaps (Task 10), a real gateway, auth, persistence, recovery UI or media mapping.

**Lifecycle contract**

```text
stopped -> requesting -> connecting -> streaming
streaming -> reconnecting -> streaming
requesting|connecting|streaming|reconnecting -> stopping -> stopped
requesting|connecting|streaming|reconnecting -> failed -> stopped
stopping -> failed -> stopped   (only when cleanup exceeds the local timeout)
```

- `SessionCoordinator` remains the sole owner of Start/Stop, session IDs, snapshots and cleanup. It now has explicit `handleConnectionInterrupted` / `handleConnectionRestored` state transitions. They deliberately do not schedule a retry or replay audio; Task 10 supplies that policy and invokes these transitions.
- A typed failure moves the session into `failed` before cleanup. `failed` blocks a new Start, exposes a safe error snapshot, and becomes `stopped` only when the existing cleanup attempt settles. This prevents two captures overlapping if browser resource release hangs.
- Cleanup owns an injected `CoordinatorClock` and uses a 2,000 ms watchdog. If Stop cleanup is still pending when it fires, state becomes `failed` with `cleanup_failed`; the original cleanup promise continues, and only its later settlement moves state to `stopped`. Repeated Stop calls share that promise. This is a safety boundary, not a measured proof that all browser cleanup completes within two seconds; Task 14 owns the browser measurement.
- The protocol-v1 `sessionStateSchema` and side-panel status/alert rendering now accept `reconnecting` and `failed`. Stop is idempotent at coordinator level in every phase. The visible Stop control remains disabled once cleanup is already running to avoid a misleading second user action.
- Product decision from the unverified Task 1 browser note: do not add broad `tabs` permission merely to classify hidden `chrome://` URLs. The MVP demo uses supported lesson/media tabs; when Chrome exposes a URL, the existing scheme guard still rejects non-HTTP(S)/file URLs. User-facing text no longer asserts that every browser-internal page is necessarily protected.

**Tests and validation**

- Reducer tests cover reconnecting/restored transitions, failure before cleanup, cleanup timeout and eventual settlement.
- Coordinator tests use a deterministic fake clock to prove a hung Stop becomes `failed`, prohibits a new Start, shares cleanup ownership, and only permits a new session after the original cleanup resolves. They also cover stale reconnect transitions.
- After the Task 3 changes: `pnpm typecheck`, `pnpm test`, `pnpm build`, and `git diff --check` passed. Captions: 10 test files / 98 tests. Core: 1 test file / 4 tests. Browser currently has no tests.
- No browser run was performed for Task 3. The Task 1 browser note remains reported-but-not-independently-verified evidence; Edge, physical toolbar interaction, screen readers, 400% zoom, axe-core, service-worker restart, and long-run measurement remain open.

### 2026-11-22 — Task 4 bounded PCM16 audio processing

**Scope:** replace the temporary `MediaRecorder`/WebM transport with a bounded, memory-only PCM16 pipeline (C-2, C-5, C-7, C-12). This closes the 22 November scope. It does not implement production gateway endpoints (Task 5), credentials/quotas (Task 6), a provider adapter (Task 7), retry/backoff/replay (Task 10), or visible/persisted transcript gaps (Tasks 8/10/11).

**Audio pipeline**

- The offscreen document loads a bundled `AudioWorklet` asset. It downmixes the captured tab to mono, clamps Web Audio float samples, encodes signed little-endian PCM16, and posts transferable frames of approximately 20 ms.
- Each frame carries a monotonically increasing `seq`, integer `startSample`, `sampleCount`, the actual `AudioContext.sampleRate`, and an `ArrayBuffer`. The main thread validates shape, byte length, sample rate, exact sequence and contiguous sample timing before accepting a worklet message.
- Playback remains a separate direct `MediaStreamAudioSourceNode -> AudioContext.destination` branch. The worklet output is silent and remains connected only to keep processing in the rendered graph, so it cannot double captured audio.
- Gateway negotiation now requires `{ encoding: "pcm_s16le", sampleRateHz, channels: 1 }`. Each `audio.frame` header includes the original worklet sequence and sample timing, followed by exactly one PCM binary message. The fake gateway rejects invalid format, size, sequence and overlapping timing while accepting sequence/time gaps caused by bounded loss.

**Bounded memory and loss semantics**

- `BoundedAudioQueue` is capped independently at 512 KiB and 5,000 ms. It buffers frames while the gateway handshake is pending and drains retained frames FIFO after `stream.ready`.
- Overflow drops the oldest complete frames, zeroes their PCM buffers, and emits a validated `offscreen.audio-gap` containing timing and sequence boundaries only. No raw samples cross the runtime-message boundary.
- Task 4 records the gap as timing-only diagnostics. It is intentionally not yet shown or persisted as transcript content; Task 10 consumes the structured event and inserts the visible gap required by C-5/C-7.
- Stop clears and zeroes queued PCM before closing the worklet/audio graph, tracks, `AudioContext`, and socket. No raw audio is written to IndexedDB, files, logs or diagnostics.

**Automated evidence**

- Tests cover float-to-PCM saturation, worklet-frame boundary validation, strict frame continuity, queue byte/time limits, FIFO drain, dropped-buffer zeroing, overflow gap timing, controller startup buffering/flush, PCM gateway negotiation, frame headers, fake-gateway timing validation, and the existing capture/lifecycle/protocol regressions.
- `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build`, and `git diff --check` passed. Captions: 13 test files / 109 tests. Core: 1 file / 4 tests. `test:e2e` currently has no package suites and therefore provides no browser evidence.
- The production extension build contains `assets/pcm16-worklet-*.js`; manifest permissions remain `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, with minimum Chrome 116.

**Not verified:** the new AudioWorklet/PCM path has not been run in a real Chrome/Edge session. The reported Task 1 browser run exercised the superseded `MediaRecorder` path, so it is not evidence that current PCM capture, audible playback or Stop cleanup work in a browser. A current-build browser run is required before packaging.

### 2026-11-23 — Task 5 speech gateway with a fake provider

**Scope:** `apps/speech-gateway` health and WebSocket stream endpoints, protocol-v1 negotiation, frame validation, session limits, cleanup, the provider port and a deterministic fake provider (C-3, C-5, C-12). Not included: credentials, grants, hashed codes, per-grant concurrency or audio quota (Task 6), a real provider (Task 7), reconnect or visible gaps (Task 10). No browser run was performed.

**Shared protocol (deviation from the suggested source structure)**

- The gateway WebSocket contract moved from `apps/captions/src/protocol/{gateway-messages,sequence-guard}.ts` and the shared parts of `common.ts` to `packages/core/src/speech-protocol/`, exported as the subpath `@accessibility/core/speech-protocol`. It contains the protocol version, ID/`seq`/time-range/transcript-event schemas and types, `parseMessage`, the sequence guard, PCM16 constants and the gateway messages. It depends only on Zod, so core stays browser-free and provider-free, and no new package was needed. Captions imports it directly; `src/protocol/common.ts` keeps only Captions failure/terminal-reason schemas and `isAddressedTo`. `audio-frame.ts` and `live-transcript.ts` re-export the moved PCM and transcript types for their existing callers.
- Protocol additions, all backward compatible within v1: a client `stream.end {reason: {code: "client_stop"}}`, which the Captions client now sends from `close()` after `stream.ready` before closing the socket; and gateway end codes `unsupported_encoding`, `unsupported_sample_rate`, `origin_not_allowed`, `unauthorized`, `server_busy`, `idle_timeout`, `session_duration_exceeded`, `provider_unavailable`, `provider_error`, `server_shutdown`. The Captions client still maps every end code except `unsupported_version` to `socket_failed`, with the code in the diagnostic. Task 6/10 decide user-facing reasons for them.
- `apps/captions/fake-gateway` and `tests/fake-gateway.test.ts` were retired. The extension's `GATEWAY_STREAM_URL` is `ws://127.0.0.1:8787/stream`, served by `pnpm dev:gateway`. The loopback coverage moved to the gateway integration tests, which drive the real server over a real loopback WebSocket with the shared schemas.

**Gateway behavior**

- `GET /health` → `{status: "ok", service: "speech-gateway", protocolVersion: 1, provider}`. No counters, sessions or secrets.
- `GET /stream` (`@fastify/websocket` 11.3.7, `ws` 8 underneath, library `maxPayload` = 1 MiB protocol maximum). Origin is checked first: configured `chrome-extension://<id>` values, or, only when `NODE_ENV` is not `production` and no IDs are configured, any well-formed `chrome-extension://[a-p]{32}` origin. Web origins and missing origins get `stream.end origin_not_allowed` (`sessionId: null`, `seq` 0) before any message is read. Production refuses to start without `SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS`, and the dev allow-all `StreamAuthorizer` refuses production, so the gateway cannot be hosted before Task 6.
- Negotiation: `stream.configure` must arrive within 5 s. Encoding must be `pcm_s16le` mono (`unsupported_encoding` otherwise), sample rate an integer within 8,000–96,000 Hz (`unsupported_sample_rate`), and language `en` (`invalid_configuration`). Admission then reserves a process slot (`server_busy` at `SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS`, default 4), calls the authorizer port, and opens the provider (`provider_unavailable` on failure). Only then is `stream.ready` (`seq` 0) sent; audio before it is `not_configured`.
- Frames: each header is checked against the session ID (`stale_session`), the configured `SPEECH_GATEWAY_MAX_FRAME_BYTES` (default 64 KiB, `frame_too_large`, close 1009), strictly increasing `seq` and non-overlapping capture timing (`bad_sequence`). Exactly one binary payload of `byteLength` must follow (`bad_sequence` for mismatch, orphan payload or missing payload). `seq` and time gaps from client-side loss are accepted. Text messages are limited to 4 KiB.
- Limits: the wall-clock limit (`SPEECH_GATEWAY_MAX_SESSION_SECONDS`, default 1,800 s, covering the 20-minute demo) runs from `stream.ready`. Received audio beyond the same limit also ends the stream. The idle timeout (default 15 s) uses one rescheduled deadline timer, not one timer per message. All of these end with `session_duration_exceeded` or `idle_timeout`. Clock and timers are injected (`Scheduler`), and tests use a fake scheduler.
- Provider port: `SpeechProvider.open(config, listener)` → `SpeechProviderSession {write, close}`; events `interim | final | error{unavailable|failed} | closed`. Provider types never reach the protocol. The gateway normalizes results into `seg-N` segment IDs with per-segment revisions from 0 and server `seq`. A `CaptureTimeline` maps provider (concatenated-audio) time back to capture time, so a range after client-side frame loss keeps its true capture position. Provider `error`/`closed` map to `provider_error`/`provider_unavailable` (close 1011).
- `FakeSpeechProvider` (`SPEECH_PROVIDER=fake`, the default and only provider): one utterance per 2 s of received audio, cycling four fixed phrases, at most one interim per write at each 0.5 s boundary, final at the segment end. Output depends only on sample counts, so the same audio gives the same finals for any frame size (tested). Failure injection (`unavailable`, `failAfterSeconds`, `closeAfterSeconds`) drives the error tests. Events are delivered on a microtask and dropped after `close`.

**Cleanup semantics**

- A stream ends exactly once, through client `stream.end` (close 1000, no reply), disconnect/socket error (nothing sent), any gateway rejection or limit (typed `stream.end` with the next `seq`, then a mapped close code: 1008 policy, 1009 too large, 1011 provider, 1013 busy, 1001 shutdown), or shutdown. Ending clears the deadline and idle timers, closes the provider session once (including a provider whose `open` resolves after the client already left), and releases the authorizer lease and the process slot once each. `app.close()` sends `server_shutdown` to live streams and terminates sockets that have not closed after 1 s.
- Logs: one `stream ended` line per stream with the end code and counts only (frames, audio bytes, transcript events, dropped provider events, stream milliseconds). No audio, transcript text, session IDs, origins or credentials. Fastify request logging is silenced on both routes. A test checks the captured log stream for transcript words and the session ID.

**Build:** `pnpm --filter @accessibility/speech-gateway build` now bundles with esbuild 0.28.2 into `dist/index.js`; fastify, `@fastify/websocket`, ws and zod stay external. `tsc` cannot emit the workspace package because core ships TypeScript source. `pnpm --filter @accessibility/speech-gateway start` ran the bundle and `/health` answered.

**Automated evidence (2026-11-23, repository root, pnpm 12.21.0, no environment overrides)**

- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Speech gateway: 2 files / 47 tests (health; happy path configure → ready → frames → interims → final → client `stream.end` → close 1000 with provider closed once and no pending timers; capture-time mapping across a gap; unsupported version, encoding, channels, sample rates and language; configure deadline; web, malformed and missing origins; configured IDs; oversized header, payload and text; header/payload mismatch; orphan and missing payloads; duplicate, decreasing and overlapping frames; accepted gaps; malformed JSON and stale sessions; wall-clock and audio duration limits with the fake clock; idle timeout and its postponement; process slot exhaustion and release; disconnect cleanup; late provider open after disconnect; shutdown; provider error, unavailable and self-closed mapping; log privacy; config, origin policy, timeline, normalizer, fake-provider determinism and registry units). Captions: 11 files / 96 tests (109 before, minus the 9 retired fake-gateway tests and the 4 sequence-guard tests moved to core; the client `stream.end` assertion was added to an existing test). Core: 6 files / 71 tests (includes the moved sequence-guard tests). Browser: 4 files / 39 tests. UI: 3 files / 16 tests.
- `pnpm build`: exit 0. `git diff --check`: exit 0.
- `pnpm dev:gateway` printed `Server listening at http://127.0.0.1:8787` and `speech gateway ready` (`provider: fake`, `originPolicy: any-extension (development)`, `authorizer: dev-allow-all`). `curl http://127.0.0.1:8787/health` returned HTTP 200 `{"status":"ok","service":"speech-gateway","protocolVersion":1,"provider":"fake"}`. A manual WebSocket upgrade with `Origin: https://evil.example` produced a `stream ended` log with `"end":"origin_not_allowed"`. The process was stopped and port 8787 was free afterwards.

**Not verified:** the extension against this gateway in a real Chrome/Edge session (current PCM16 build plus `pnpm dev:gateway`); back-pressure from a slow client socket (no send-buffer limit yet); behavior at 4 concurrent full-length streams.

### 2026-11-23 — Task 6 access grants and quotas

**Scope:** access-code exchange, hashed codes, signed short-lived stream credentials, per-grant expiry/concurrency/audio quota and release (C-3, C-12), plus the Captions access flow. Not included: a real provider (Task 7), reconnect (Task 10), server persistence, HTTPS deployment (Task 15). No browser run was performed.

**Gateway (`apps/speech-gateway/src/auth/`)**
- Codes are configured only as scrypt hashes in `SPEECH_GATEWAY_ACCESS_CODE_HASHES` (`scrypt:<log2N>:<r>:<p>:<salt>:<key>`, N = 2^15, r = 8, p = 1, 16-byte salt, 32-byte key; salted and memory-hard, so no pepper). `pnpm --filter @accessibility/speech-gateway hash-code` reads the code from stdin or creates one with `--generate`; only the hash goes to stdout. Each hash is one grant; its ID is a SHA-256 of the hash. Grant policy comes from `SPEECH_GATEWAY_GRANT_{MAX_CONCURRENT_STREAMS (1), AUDIO_SECONDS (3600), EXPIRES_AT}`.
- `POST /v1/session-credentials {accessCode}` (shared Zod contract in `@accessibility/core/speech-protocol`, `credential-exchange.ts`): origin check (a present Origin must be an allowed extension origin, a missing one is allowed), per-IP token bucket (5 attempts, 5/min, `429` + `Retry-After`) before body parsing and scrypt, then constant-time verification against every hash without early exit. Responses: `201 {protocolVersion, credential, expiresAt}`, `401 invalid_access_code`, `403 grant_expired | quota_exhausted | origin_not_allowed`, `400 invalid_request` (parser messages are not echoed); all `Cache-Control: no-store`.
- Credential: `sc1.<payload>.<HMAC-SHA256>` over `{g: grantId, exp, n: nonce}`, verified with `timingSafeEqual` before parsing. TTL `SPEECH_GATEWAY_CREDENTIAL_TTL_SECONDS` (1800), capped at grant expiry. Key `SPEECH_GATEWAY_CREDENTIAL_SECRET` (≥ 32 characters); empty in development means a random key per process.
- Transport: the credential travels in `stream.configure.credential` (new optional field, max 1024 characters). Browsers cannot set `Authorization` on a WebSocket, and the first message keeps it out of URLs and `Sec-WebSocket-Protocol` headers. The session drops it after admission.
- `createGrantAuthorizer` replaces the dev allow-all authorizer. It verifies the credential and calls the synchronous `GrantStore.reserveStream`, so check-and-reserve cannot interleave. Admission now authorizes **before** taking a process slot (a deliberate order change from Task 5), so unauthenticated clients never hold one. Missing, malformed, tampered or expired credentials and unknown or expired grants are `unauthorized` (1008). The grant at its stream limit is the new end code `concurrency_limit` (1013). A used-up quota is the new end code `quota_exhausted` (1008). Each accepted frame adds `sampleCount / sampleRateHz` to the grant's shared quota; the frame that reaches the quota is not forwarded. Grant expiry caps the stream duration (`session_duration_exceeded`); credential expiry is checked at admission only.
- Release: the lease is released exactly once by the existing `StreamSession` cleanup on client stop, disconnect, idle/duration timeout, provider error, rejection and shutdown.
- `SPEECH_GATEWAY_DEV_ALLOW_ALL=true` keeps the allow-all authorizer for protocol work only (no exchange route) and is refused in production. Production also requires hashes and the credential secret.
- Restart semantics: no server persistence. Grants, used audio, active streams and rate-limit buckets are in memory behind the `GrantStore` port and reset on restart. Credentials survive a restart only with a configured secret.
- Never logged: codes, hashes, secret, credentials, grant IDs. Exchange outcomes are logged as codes only.

**Captions extension**
- Side panel: a **Caption access** section with the new shared `TextField` (`packages/ui`), labelled "Access code", error linked by `aria-describedby`, polite status text for the exchange result and expiry time. The field is cleared after submit. Start without access moves focus to the field with an explanation. The C-1 disclosure and consent are unchanged.
- The code goes to the service worker once (`access.submit`, validated, max 128 characters). `AccessController` exchanges it (`credential-exchange-client.ts`, response validated with the shared Zod schema, 10 s timeout), stores only `{credential, expiresAt}` in `chrome.storage.session` (`CredentialStore`, validated on read, treated as expired 30 s early) and publishes an `access.snapshot` that has no code or credential.
- `SessionCoordinator.start` reads the credential **before** tab capture. With none it fails with `credential_required`. Otherwise the credential goes only to the offscreen document (`offscreen.start.credential`) and into `stream.configure`. On `unauthorized` the coordinator discards the credential, and the panel asks for the code again.
- New failure codes with distinct panel messages: `credential_required`, `unauthorized`, `quota_exhausted`, `concurrency_limit`, `gateway_busy` (from `server_busy`). Exchange failures have their own messages (`invalid_access_code`, `grant_expired`, `quota_exhausted`, `rate_limited`, `gateway_unreachable`, `exchange_rejected`, `invalid_response`, `credential_expired`, `credential_rejected`).
- Permissions: `storage` (for `storage.session`) and the single host permission `http://127.0.0.1:8787/*`, derived from `GATEWAY_BASE_URL` in `src/config.ts`. The host permission lets the service worker POST without CORS; the WebSocket needs none. Built manifest: `"permissions":["activeTab","tabCapture","offscreen","sidePanel","storage"],"host_permissions":["http://127.0.0.1:8787/*"]`.

**Automated evidence (2026-11-23, repository root, no environment overrides)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Speech gateway 3 files / 70 tests (was 47; new `tests/access.test.ts`: hashing, signer tamper/expiry/other key/malformed, grant store, rate limiter, config without echoing secrets, dev flag refused in production; exchange valid/TTL capped by grant expiry/wrong code/malformed bodies/web origin/rate limit with fake clock/absent in dev mode; stream admission with valid, missing, tampered and expired credentials; 5 parallel admissions with limit 2 giving exactly 2 ready and 3 `concurrency_limit`; quota exhaustion mid-stream then at admission and exchange; shared quota across two streams; release on client stop, disconnect, idle timeout and provider error; grant expiry ending a live stream; log privacy). Captions 12 files / 112 tests (was 96; exchange response schema validation and error mapping, credential store, access controller storing only the credential, runtime message validation, failure-message mapping, coordinator requiring the credential before capture, discarding it on `unauthorized` only, and keeping it out of snapshots and diagnostics). UI 3 files / 17 tests (was 16; `TextField` plus axe). Core 6 / 71 and Browser 4 / 39 unchanged.
- `pnpm build`: exit 0. `git diff --check`: exit 0.
- `pnpm dev:gateway` with a freshly generated hash in `SPEECH_GATEWAY_ACCESS_CODE_HASHES` (code and hash discarded afterwards) logged `speech gateway ready` with `"authorizer":"grants","credentials":"/v1/session-credentials","grants":1,"credentialSecret":"random-per-process"`. `GET /health` → 200 `{"status":"ok","service":"speech-gateway","protocolVersion":1,"provider":"fake"}`. Exchange with the code and an extension Origin → 201 `no-store` `{"protocolVersion":1,"credential":"<redacted, sc1…, 146 characters>","expiresAt":…}`. Wrong code → 401 `invalid_access_code`. `Origin: https://evil.example` → 403 `origin_not_allowed`. Bad body → 400 `invalid_request`. The 6th attempt → 429 `rate_limited`, `Retry-After: 12`. Over a real WebSocket: valid credential → `stream.ready`, then close 1000; tampered → `unauthorized`, 1008; missing → `unauthorized`, 1008; the same valid credential again → `stream.ready`, which shows the single grant slot was released. Log lines contained only outcome codes and counts. The process was stopped and port 8787 was free.

**Not verified:** the access flow and host permission in a real Chrome/Edge session (exchange from the service worker, `storage.session` contents, panel focus and screen-reader announcements); HTTPS deployment; behavior across a gateway restart with a configured secret.

### 2026-11-23 — Task 7 Deepgram speech provider

**Scope:** the first real `SpeechProvider`, a Deepgram live-streaming adapter in `apps/speech-gateway/src/providers/deepgram/`, provider selection and key handling (C-3, C-4, C-5, C-12). Not included: reconnect or visible gaps (Task 10), the full transcript reducer (Task 8), deployment (Task 15).

**Live Deepgram verification: BLOCKED — no API key; adapter verified only against documented message shapes via fake transport.** No real provider endpoint was called and no account or secret was created.

**Provider contract (Deepgram docs, read 2026-11-23)**
- [Live streaming API reference](https://developers.deepgram.com/reference/speech-to-text/listen-streaming) (AsyncAPI): `wss://api.deepgram.com/v1/listen`, `encoding` enum incl. `linear16`, `sample_rate`, `channels`, `interim_results`, `punctuate`, `smart_format`, `model`; `Authorization` header; server messages `Results` (`start`, `duration`, `is_final`, `speech_final`, `channel.alternatives[].transcript`), `Metadata`, `UtteranceEnd` (`channel`, `last_word_end`), `SpeechStarted`, `Error` (`variant`, `description`), plus `ConfigureSuccess`/`ConfigureFailure`. The reference states fatal failures close the socket with a close frame and no `Error` message.
- [Audio Keep Alive](https://developers.deepgram.com/docs/audio-keep-alive): `{"type":"KeepAlive"}` text frame every 3–5 s; 10 s without audio or KeepAlive closes the stream (`NET-0001`).
- [Close Stream](https://developers.deepgram.com/docs/close-stream): `{"type":"CloseStream"}` makes the server flush results, send `Metadata` and close.
- From prior knowledge, not confirmed on those pages: the `Token <key>` scheme (the docs' code samples use it, the schema only names the header); the HTTP status meanings on a refused upgrade (401/402/403/429/5xx); `nova-3` as the default model name; an 8–48 kHz range (the reference types `sample_rate` as "Any type").

**Decisions**
- `SpeechProvider.supports(config)` is new on the port and runs during negotiation, before credential, slot or upstream use. Deepgram accepts `pcm_s16le` mono at 8,000–48,000 Hz; other rates end with `unsupported_sample_rate` (the gateway still negotiates 8–96 kHz for the fake provider). `open` re-checks and never connects for an unsupported format.
- Normalization: non-final `Results` → `interim` of the current segment; `is_final: true` → `final`, and the gateway normalizer opens the next segment (`speech_final` and `UtteranceEnd` are not used for segmentation). Empty interims and empty finals without a shown interim are dropped. An empty final after a shown interim is sent as an empty `final` so the client removes the provisional text; `apps/captions/src/transcript/live-transcript.ts` now treats an empty final as a retraction, not a finalized segment (Task 8 must keep this). Provider `start`/`duration` are seconds of received audio and go through the Task 5 `CaptureTimeline`, so dropping results never shifts later timing.
- Failures carry a `ProviderFailureReason` code. Upgrade 401/403 `auth_rejected`, 402 `payment_required`, 429 `rate_limited`, 5xx `provider_server_error`, other `request_rejected`, network error and a 10 s open timeout → `provider_unavailable`. Malformed messages (Zod), `Error` messages, non-1000 closes, send failures and more than 1 MiB unsent audio → `provider_error`. A 1000 close mid-stream → `provider_unavailable`. `Error` is treated as fatal although Deepgram keeps the socket open after a `SchemaError`, because the adapter only sends KeepAlive and CloseStream. Unknown message types are ignored. The gateway logs the reason code only; HTTP bodies, close reasons and descriptions are discarded unread.
- Close: `CloseStream`, then wait for the server close at most 1.5 s, then `terminate`; the socket is released once and `close()` is idempotent. KeepAlive is sent after 3 s without outgoing audio (worst case about 6 s between sends, below Deepgram's 10 s). Results flushed after `CloseStream` are discarded, because the gateway calls `close` only after the client stream has ended and the client closes its socket right after `stream.end`; delivering the last flushed final would need a draining step in the protocol.
- Config: `SPEECH_PROVIDER=fake|deepgram`. `DEEPGRAM_API_KEY` is required only for `deepgram` (shape-checked, never echoed in errors); `DEEPGRAM_MODEL` defaults to `nova-3`. `NODE_ENV=production` refuses `fake` unless `SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER=true`, which logs a startup warning. The key is held in a `Secret` (`src/secret.ts`) that JSON-serializes, stringifies and inspects as `[redacted]`; only the upgrade header reveals it.
- `ws` moved from dev to runtime dependencies of the gateway because the adapter's default socket factory imports it.

**Automated evidence (2026-11-23, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Speech gateway 4 files / 102 tests (was 70; new `tests/deepgram.test.ts` with hand-written fixtures in `tests/deepgram-fixtures.ts`: format refusal before connecting, request URL and header, PCM forwarding as a copy, KeepAlive during silence, back-pressure, interim → final, multiple segments, empty transcripts and retraction, Metadata/UtteranceEnd/SpeechStarted/unknown ignored, 5 malformed cases, `Error`, upgrade 401/403/402/429/500/503/400, network error, open timeout, abrupt and normal close, CloseStream flush, flush timeout, key required and redacted, malformed key not echoed; gateway integration through `DeepgramProvider` over a fake transport delivering interim then final in capture time across a client gap, CloseStream on client stop, 401 upgrade → `provider_unavailable` with `auth_rejected` logged, 96 kHz refused before connecting, malformed mid-stream → `provider_error`; key absent from client messages and logs). The production config test now requires `SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER=true` for `fake`. Captions 12 files / 113 tests (was 112; empty-final retraction). Core 6 / 71, Browser 4 / 39, UI 3 / 17 unchanged; Reader has no tests.
- `pnpm build`: exit 0. `git diff --check`: exit 0.
- The built bundle with `SPEECH_PROVIDER=deepgram` and a fake key answered `/health` with `"provider":"deepgram"`; the key did not appear in its log. `NODE_ENV=production` with the fake provider refused to start with the `SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER` message.

**Not verified:** any live Deepgram session (latency, actual result cadence, close codes, `Token` auth, rates other than 16 kHz); the real `ws` socket factory against a server (only the injected fake transport is tested); the extension against a Deepgram-backed gateway in Chrome/Edge.

### 2026-11-23 — Task 8 deterministic transcript reduction

**Scope:** the property-tested transcript reducer, explicit gaps and conversion to shared document blocks (C-4, C-5, C-7). Not included: reconnect gaps (Task 10), persistence and search (Task 11), media-time mapping (Task 12), export (Task 13). No browser run was performed.

**Reducer (`apps/captions/src/transcript/transcript-reducer.ts`, replaces `live-transcript.ts`)**
- Pure and browser-free. State belongs to one session; events of another session are ignored, so segments are keyed by `(sessionId, segmentId)`. `reduceTranscript(state, input)` returns `{state, outcome}` with `applied`, `ignored` (`other_session | stale_revision | duplicate | after_final | empty_gap`) or `conflict`. An ignored event returns the same state object.
- Interim: replaces the shown revision only when its revision is newer; an equal revision is a duplicate. A final with a revision older than the shown interim is ignored.
- Final: terminal. Removes the segment's provisional text and records the segment as closed. An empty (after NFKC/whitespace normalization) final is kept as the Task 7 retraction: it removes provisional text, closes the segment and creates no caption. Later events for a closed segment are ignored; a final with different text, or any revision newer than the accepted one, increments `conflicts` and returns outcome `conflict`. Accepted text never changes. The coordinator reports a conflict with the segment ID and running count only, never text.
- Gaps: new core protocol type `TranscriptGapEvent {type: "gap", sessionId, range, reason}` with `transcriptGapEventSchema` and `TRANSCRIPT_GAP_REASONS` (`buffer_overflow`, `connection_lost`, `provider_unavailable`) in `@accessibility/core/speech-protocol`. The existing validated `offscreen.audio-gap` message (Task 4) is mapped by the coordinator to a `buffer_overflow` gap in `connecting`, `streaming` and `reconnecting`; the timing-only diagnostic report was removed because the gap is now visible. Zero-length gaps are ignored. Overlapping or touching gaps merge into their union with the union of reasons, so the result does not depend on arrival order. The gateway does not send gaps in protocol v1: provider loss currently ends the session; Task 10 emits `connection_lost` gaps through the same reducer path.
- Order: finalized captions and gaps are kept sorted by capture start, then end; gaps sort before a caption with an identical range; then segment ID. Arrival order has no effect.
- Memory: provisional segments are capped at `MAX_INTERIM_SEGMENTS` = 8 (earliest dropped). Finalized captions grow with the session, bounded in practice by the gateway's 1,800 s session limit. Closed-segment records (revision and normalized text) are kept for the session to reject late events.

**Snapshot size decision:** snapshots stay whole (no delta protocol; a port is ordered and a new port receives the current snapshot), but the side-panel view (`TranscriptView`) now carries at most `MAX_VIEW_ENTRIES` = 200 recent finalized captions and gaps plus `omittedEntryCount`, and the provisional segments. The schema enforces both caps. The full transcript stays in the coordinator (`getTranscript()`) for Tasks 11 and 13. The panel renders captions and gaps in one `role="log"` list; a gap has a visible "Gap:" label and a solid rule, not color alone; an omitted-entries note appears when the cap applies. Task 9 owns the full panel.

**Document conversion:** `toAccessibleDocument(state, {title, sourceUrl, clock, previous?})` returns a core `DocumentResult`. Blocks: `caption` with the caption text, and `gap` with text such as "Audio unavailable from 0:12 to 0:19" (start floored, end ceiled). Both use `sourceType: "transcript"` and the capture time range; `media` is reserved for Task 12 mapped times. IDs: document `captions-session:<sessionId>`, caption `<sessionId>:caption:<segmentId>`, gap `<sessionId>:gap:<start>-<end>`. A merged gap gets a new ID because its range changed; bookmarks apply only to finalized captions (C-8). With `previous`, core `updateDocument` keeps the document ID and `createdAt`, and explicit IDs keep finalized blocks stable. Provisional text is never included. A non-http(s) `sourceUrl` returns the core validation error.

**Tests:** `apps/captions/tests/transcript-reducer.test.ts` (fast-check, resolved from the root dev dependency because an offline `pnpm add` to the Captions package could not resolve registry metadata): unit tests for revisions, duplicates, delayed interims, conflicts, retraction, other sessions, chronological order, interim cap, gap merge/ignore/schema, gap text and time format, view cap, document shape and invalid URL. Properties over canonical gateway-style streams with random duplication and permutation: (1) the delivered stream reduces to the same entries and provisional segments as the canonical stream, with no conflicts; (2) each non-empty final appears exactly once and accepted text never reverts or disappears; (3) entries are chronological and gaps disjoint with positive duration; (4) conversion validates with `validateDocument`, is pure, excludes provisional text, and an update from an earlier document keeps its ID, `createdAt` and every earlier caption block unchanged. Coordinator tests cover the audio-gap entry and conflict reporting without text. Task 8 is not flagged as a PBT task in the spec tooling, so no PBT status was recorded.

**Automated evidence (2026-11-23, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Captions 12 files / 128 tests (was 113). Core 6 / 71, Speech gateway 4 / 102, Browser 4 / 39, UI 3 / 17 unchanged.
- `pnpm build`: exit 0. `git diff --check`: exit 0.

**Not verified:** the gap and capped-view rendering in a real side panel, screen-reader announcement of gap entries, and transcript size and memory over a 20-minute run (Task 14).

### 2026-11-24 — Task 9 accessible side panel

**Scope:** the side panel views for C-1, C-6, C-11 and C-13: disclosure, Start/Stop, textual status, current and final captions, caption display preferences, an opt-in provisional-announcement mode and missed-moment recovery. Not included: reconnect policy (Task 10), persistence/search/bookmarks (Task 11), source navigation (Task 12), export (Task 13). No browser or screen-reader run was performed.

**Structure** (`apps/captions/src/captions/`): `captions-app.tsx` composes the disclosure, caption access, `session-controls.tsx` (status, consent, Start/Stop, alerts), `live-caption.tsx` (current provisional text and the opt-in announcer), `transcript-view.tsx` (finals and gaps in `role="log"`), `recovery-view.tsx` and `caption-preferences.tsx`. Pure modules: `recovery-window.ts`, `announcement-throttle.ts`, `contrast.ts`, `preferences-model.ts`; `preferences-store.ts` is the storage port; `use-throttled-announcement.ts` binds the throttle to React. Existing behaviour is kept: `aria-disabled` Start/Stop, access first then consent, polite status, always-mounted alert, provisional text outside live regions, "Gap:" labels, omitted-entry note.

**Decisions**
- **Initial focus:** on open the `h1` "Captions" (tabindex -1, `preventScroll`) receives focus, so the first Tab reaches the first control and a screen reader entering the panel hears the application name (Task 1 finding 2). Nothing else moves focus without a user action.
- **Consent** stays panel-local and must be confirmed again whenever the panel opens (Task 1 finding 3): transmission requires an explicit confirmation each time, and the checkbox has no effect while a session is active.
- **Recovery boundary:** the latest finalized capture end time (largest `endSeconds` of any caption or gap) at activation. The panel has no capture clock, and later audio is at most provisional, which recovery never shows. Window: closed interval `[boundary − 45 s, boundary]`; an entry is included when `start <= boundary && end >= boundary − 45`. The window is snapshotted once (`openRecovery`) and never recomputed, so its content cannot change or scroll.
- **Newer count:** finalized captions whose IDs were not present at activation (so a delayed final landing inside the window is counted too); gaps are not counted. Shown as "N newer caption blocks are available." in a polite `role="status"`, first value immediately, then at most once per 5 s with the latest count.
- **Recovery enablement:** "Recover missed moment" is enabled only in `streaming`/`reconnecting` with at least one finalized entry or gap; otherwise `aria-disabled` with a linked hint. While open it replaces the final-captions log (the current provisional caption stays visible above), and the button is not rendered.
- **Recovery focus:** Recover moves focus to the recovery heading ("Missed moment: 0:21 to 1:06"); Return to live captions closes the view, shows the current log and restores focus to the Recover button (its trigger, per accessibility.md).
- **Selection:** captions in the window are a native radio group; gaps are not selectable. The choice is held in panel state and reported through `onRecoverySelectionChange({sessionId, entryId, segmentId, range})`, and cleared (`null`) on Return. No export UI (Task 13).
- **Time ranges:** each recovery entry shows `0:12–0:19` visibly and "0:12 to 0:19" to assistive technology (start floored, end ceiled, as in gap text).
- **Provisional announcements:** off by default. With "Announce provisional captions" on, a visually hidden polite region receives provisional text at most every 2 s (`reduceAnnouncement`); pending text is dropped when a caption becomes final and the interval restarts, so the final, read by the log, is not followed at once by new provisional text.
- **Colours:** six named pairs instead of free pickers, each with its measured ratio in the option label: black on white 21.0, white on black 21.0, yellow (#ffff00) on black 19.5, black on yellow 19.5, white on dark blue (#002a5c) 14.1, black on cream (#fbf3d5) 18.8 (rounded down). The schema rejects any pair under 4.5:1 (`contrastRatio`, WCAG 2.2 formula, tested). Caption surfaces use the pair's foreground for borders and the focus ring and set `color-scheme`/`accent-color`, so native radios stay visible on dark pairs. Provisional text uses the caption foreground (not a muted colour), distinguished by label, italics and dashed rule.
- **Text size:** 100–250 % of the standard caption size (default 125 %), applied through `--caption-scale`. Colours through `--caption-fg`, `--caption-bg`, `--caption-scheme` on `<main>`.
- **Reduced motion:** the panel has no animation. The toggle sets `data-reduce-motion="true"` (shared tokens then disable transitions and smooth scrolling); with it or the system `prefers-reduced-motion`, the scroll to the recovery heading is instant instead of smooth.
- **Panel position: not applicable.** Chrome decides whether the side panel opens on the left or right (Settings › Appearance › Side panel) and offers no extension API for it, so the preferences section explains this instead of providing a control. The Edge equivalent was not checked.
- **Persistence:** preferences in `chrome.storage.local` (`captions.preferences`) behind the `CaptionPreferencesStore` port; Zod-validated on read with per-field repair (an invalid field falls back to its default and the panel says so), validated again before save. Load/save failures are reported in text and through `reportError`; changes apply immediately and focus stays on the control. Task 11 may move them behind the same port.

**Dependencies:** `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `jsdom` 31.0.1 and `axe-core` 4.14.1 were added as Captions dev dependencies at the versions already in the lockfile (packages/ui). `pnpm add --offline` failed on missing registry metadata for the supply-chain check; an online `pnpm install` resolved them with no new package versions (12 lockfile lines, importer entries only). `fast-check` still comes from the root.

**Tests** (Captions 16 files / 157 tests, was 12 / 128): `recovery-window.test.ts` (boundary from captions and gaps, inclusive edges, gap-before-caption order, no provisional text, newer count incl. a delayed final; properties: exact overlapping set in chronological order independent of input order with gaps included, and a frozen window that later entries never enter with each later caption counted once), `announcement-throttle.test.ts` (immediate first, trailing latest, supersede drops pending, interval after final, no repeats; property: at most one announcement per interval and nothing superseded announced), `caption-preferences.test.ts` (WCAG reference ratios, invalid hex, every pair ≥ 4.5:1, schema defaults, per-field repair, CSS variables, store round trip, repaired flag, invalid save refused), `captions-app.test.tsx` (jsdom: axe on stopped, active and recovery-open views with `color-contrast` disabled because jsdom has no layout; initial heading focus; access → consent → Start; reconnecting/failed text; provisional text outside live regions and no announcer by default; opt-in polite announcer; preference change keeps focus and updates CSS variables and `data-reduce-motion`; recovery frozen while a new final and provisional text arrive, focus kept on the heading, count after 5 s, selection callback, Return restores focus to the trigger and clears selection; disabled Recover does nothing). Neither property test is flagged as a PBT task in the spec tooling, so no PBT status was recorded.

**Automated evidence (2026-11-24, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Captions 16 / 157, Core 6 / 71, Speech gateway 4 / 102, Browser 4 / 39, UI 3 / 17.
- `pnpm build`: exit 0; manifest permissions unchanged (`activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`).
- `git diff --check`: exit 0.

**Not verified:** any of this in a real Chrome/Edge side panel: initial focus behaviour after a toolbar click, keyboard-only flow, 200 %/400 % zoom with large caption sizes, real colour rendering and contrast of native radios on dark pairs, axe in a real browser, VoiceOver/NVDA announcement of status, log, the opt-in provisional announcer and the newer-count status; preference persistence across a browser restart; Edge's side-panel position setting.

### 2026-11-24 — Task 10 reconnect and gap behavior

**Scope:** bounded reconnect of a lost gateway stream, replay within the audio queue window, explicit `connection_lost` gaps and the exhaustion path (C-5, C-6, C-7). Not included: persistence of the finished transcript (Task 11), export (Task 13), any gateway change (none was needed). No browser run was performed.

**Where it runs:** the offscreen document owns the socket, the bounded queue and reliable timers, so it runs the policy; the service worker only mirrors state. New validated offscreen events `offscreen.connection-lost {attempt}` and `offscreen.connection-restored` drive the existing Task 3 `reconnecting`/`streaming` transitions. `offscreen.audio-gap` now accepts reason `connection_lost` and optional `firstSeq`/`lastSeq` (a range-only gap is used for delivered audio that already left the window).

**Policy (`src/offscreen/reconnect-policy.ts`, pure):** at most 4 attempts; equal-jitter exponential backoff from the injected random source, delay in `[cap/2, cap)` with `cap = min(4000, 500 · 2^(n−1))` ms (0.25–0.5 s, 0.5–1 s, 1–2 s, 2–4 s); a 20 s deadline from the loss (an attempt is never scheduled at or past it, and an attempt still pending at the deadline is aborted). Constants in `src/config.ts`. Classification is by a typed `ConnectionLoss` that `gateway-connection.ts` now attaches to every failure (`GatewayConnectionError.loss`):

| Retry | Losses |
|-------|--------|
| yes | socket closed or errored without `stream.end`; ready timeout; send failure; `provider_unavailable`, `provider_error`, `server_busy`, `server_shutdown`, `idle_timeout`, `concurrency_limit` (the lost stream may still hold the grant's single lease until the gateway notices the disconnect) |
| no | `unauthorized` (credential expired or revoked → existing unauthorized message, credential discarded), `quota_exhausted`, `session_duration_exceeded`, `origin_not_allowed`, `unsupported_*`, `invalid_configuration`, `unsupported_version` and every protocol violation (fail closed, Task 2), aborted, and any error without a typed loss |
| never reaches the policy | user Stop, tab closed, capture ended, any failure before the first `stream.ready` (a failed Start is not retried) |

**Attempt identity:** the extension session ID and the credential stay the same; each attempt is a new socket, a new gateway stream (new grant lease, new server `seq` from 0, new sequence guard) and a new generation number in the controller. Callbacks of any other generation are ignored (tested with late `onTranscript`/`onClosed` from the lost stream). Each gateway stream restarts at `seg-1`, so segment IDs of generation g > 0 are rewritten to `c<g>:seg-N` before they leave the offscreen document; generation 0 keeps `seg-N`, so existing block IDs are unchanged.

**Replay window:** frames sent on the current stream stay in a second bounded queue until a final's end time confirms them. On loss they are put back in front of the frames captured during the outage. The Task 4 queue bound (5,000 ms / 512 KiB) is the replay window; what it pushes out is lost. After reconnect the retained frames are resent in capture order (the gateway's `CaptureTimeline` keeps their true capture times). Delivered audio that left the window while connected is presumed transcribed, except that the start of any provisional segment of the lost stream marks where unfinished speech began: `[that start, first retained frame)` becomes a gap.

**Gaps and transcript:** lost ranges are merged and emitted once, as `connection_lost` gaps with exact capture ranges, when the reconnect resolves (restored, exhausted or capture ended); the reducer merges them with touching gaps (Task 8). On `connection-lost` the coordinator drops provisional text (new pure `discardProvisional`), because the lost stream can never finalize it; finals and gaps are kept, and transcript events arriving while `reconnecting` are not applied.

**Exhaustion:** all queued audio is reported as a gap, then timers, the pending attempt, queues, audio graph, tracks and socket are released once, and `offscreen.ended` carries the new failure code `reconnect_exhausted`. The coordinator goes `failed → stopped`, keeps the full transcript (`getTranscript()`, snapshot entries) for Tasks 11/13, and the panel shows "Captions lost the connection to the caption gateway and could not restore it, so capture was stopped. Your finalized captions are kept. …". Nothing restarts without a new Start (C-1).

**Tests** (Captions 18 files / 178 tests, was 16 / 157): `reconnect-policy.test.ts` (schedule, jitter bounds with fixed and property-generated random values, attempts and deadline, invalid policies, full classification table over `GATEWAY_END_CODES`); `offscreen-reconnect.test.ts` with a fake clock and scripted gateways (successful reconnect with in-window replay, one merged gap for frames pushed out, namespaced IDs, stale-stream callbacks ignored, no pending timers; range-only gap for provisional speech outside the window; Stop during an attempt and during backoff cancels everything with an empty timer queue, no later attempts, audio closed once; exhaustion after 4 attempts with gap then `reconnect_exhausted`; deadline aborts a hanging attempt; non-retryable loss ends without retry; `unauthorized` during reconnect; property over 100 random interleavings of losses and finals from current and stale streams: unique finals and zero reducer conflicts; a mutation without namespacing fails it); coordinator tests (reconnecting/streaming, provisional dropped, finals kept, gap entry, exhaustion keeps the transcript and does not restart, stale session ignored); a typed-loss test in `gateway-connection.test.ts`; queue `prepend`/`shift`/`discardThrough`. The property test is not flagged as a PBT task in the spec tooling, so no PBT status was recorded.

**Automated evidence (2026-11-24, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Captions 18 / 178, Core 6 / 71, Speech gateway 4 / 102, Browser 4 / 39, UI 3 / 17.
- `pnpm build`: exit 0; manifest permissions unchanged (`activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`).
- `git diff --check`: exit 0.

**Known limitations:** replayed audio counts against the grant's audio quota again. A loss reported before the service worker has processed the offscreen start response is not shown as `reconnecting` (the reducer only enters it from `streaming`); the offscreen document still reconnects. Audio captured during an outage that ends with the user's Stop is discarded without a gap, because the session is already stopping. Back-pressure on a slow socket is still not handled (Task 5 note).

**Not verified:** reconnect against a real gateway restart or network drop in Chrome/Edge, audible playback during the outage, status and gap announcements with VoiceOver/NVDA, and behaviour across an MV3 service-worker restart during `reconnecting`.

### 2026-11-24 — Task 11 local transcript, search and bookmarks

**Scope:** local persistence of finalized captions and gaps, restore after panel and service-worker restart, shared search, finalized-segment bookmarks and a recovery query that gives the same window from the saved document (C-7, C-8, C-11, C-13). Not included: media-time mapping (Task 12), export (Task 13), deleting saved transcripts. No browser run was performed.

**Ownership and saving** (`src/transcript/transcript-archive.ts`)
- The service worker owns persistence through `createApplicationStorage("kiroween-captions")` (Captions' own Dexie database; IndexedDB needs no manifest permission). The side panel never touches storage.
- `SessionCoordinator` gained an optional `TranscriptSink` (`sessionStarted`, `transcriptChanged`, `sessionEnded`). Calls are synchronous notifications wrapped so a throwing sink is only reported; persistence cannot block or fail capture. `sessionEnded` runs in `#startCleanup`, so Stop, every failure, reconnect exhaustion, tab close and capture end all flush.
- Only a change of `finals` or `gaps` (reference change from the reducer) schedules a save. Saves are coalesced, not a trailing debounce: the first finalized change starts a 1,000 ms timer (`ARCHIVE_SAVE_DELAY_MS`, injected timers) and later changes join it, so a final is written at most 1 s after it arrives even during continuous speech. Session end cancels the timer and writes at once. All storage work runs in one promise queue.
- Each save is `toAccessibleDocument(state, {title, sourceUrl, clock, previous})` followed by `documents.put`, so document ID, `createdAt` and finalized block IDs stay stable. Provisional text and audio never reach the archive. `removedBookmarkIds` from the repository (should stay empty because finalized captions are never removed) is reported as a count.
- Errors: a failed or invalid save sets `saveIssue` (`persistence_error`, `storage_quota_exceeded`, `invalid_document`) in the archive view; the panel shows it as polite status text ("The transcript could not be saved…"), capture continues and the next finalized change retries. Diagnostics carry error codes and counts only.
- Source URL decision: the captured tab's http(s) URL with query, fragment and credentials removed (`tabs.get` under the activeTab grant). When it is unavailable or not http(s) (file, browser pages), the source is `https://captions.invalid/unknown-source` (reserved `.invalid` TLD, accepted by core's http(s)-only validation). Title: `Captions — <tab title, max 80 characters> — <YYYY-MM-DD HH:MM> UTC` from the session start; "Captured tab" when the title is unavailable.

**Restore**
- Panel restart: the port sends `session.snapshot` (live view, as before), `access.snapshot` and a new `archive.snapshot` with at most 50 saved-session summaries (ID, title, created/updated, caption and gap counts, last end time, status `active | completed | interrupted`) plus `saveIssue` and `listIssue`.
- Service-worker restart: the shared document has no lifecycle field, so the archive stores only the active document ID in `chrome.storage.local` (`captions.transcriptSessions`, Zod-validated, IDs only) after the first successful save and clears it when the session ends. `initialize()` moves a leftover active ID to `interrupted`, lists saved documents and prunes markers of missing documents. What happens: the capture is gone (the coordinator already releases an orphaned offscreen capture on its next heartbeat), the last saved document stays openable, and the panel says "Session ended unexpectedly … Captions after m:ss were not saved." Decision: this is a text note on the list entry and opened view, not an invented gap block, because the lost range has no known end. Up to 1 s of finals before the restart may be missing.

**Protocol v1 additions** (`src/protocol/runtime-messages.ts`, all Zod-validated at receipt)
- Panel → worker: `archive.open {requestId, documentId}`, `bookmark.create {requestId, documentId, blockId, label?}` (label at most 800 UTF-16 units on the wire; core enforces trimmed, non-blank, ≤ 200 code points), `bookmark.remove {requestId, documentId, bookmarkId}`.
- Worker → panel: `archive.snapshot` (broadcast); replies only to the requesting port: `archive.transcript {requestId, operation, transcript: {document, bookmarks, status}}`, validated with core `documentSchema` and `bookmarkSchema` and rebuilt with `copyDocument`/`copyBookmark` (bookmarks of another document are rejected), and `archive.failed {requestId, operation, documentId, failure}`.
- Stale guard: the panel (`src/captions/archive-requests.ts`) applies a reply only when its `requestId` is the latest request and its document is still the open one; replies to superseded requests or closed transcripts are dropped.
- Snapshot size: the full document is sent only in `archive.transcript`, on demand. Live snapshots keep the Task 8 cap of 200 entries.
- Search decision: no search message. The panel runs core `searchDocument` on the opened document.

**Panel** (`src/captions/transcript-library.tsx`, `transcript-search.tsx`)
- **Saved transcripts** section: status text for save/list issues, a list with title, counts, status and a native **Open transcript** button (title linked by `aria-describedby`). The opened view is read-only: heading "Transcript: <title>" (focused when it loads), status line, **Close transcript** (focus returns to its Open button), **Update transcript** for an active session (the archive returns the active session as currently finalized, from memory), search, bookmarks and the entries list (captions and "Gap:" entries with visible and spoken time ranges).
- Search: native `role="search"` form, applied on submit so the count is announced once in a polite status ("2 results for “light”.", "No finalized captions match …"); gaps only with **Include gaps (missing audio) in results**; at most 100 results with a truncation note; results in document (chronological) order as buttons with time range and `<mark>` highlights from the excerpt's original-text ranges (also underlined, not colour alone); activating a result focuses the entry (tabindex -1, visible focus ring). Results recompute when an active transcript is updated.
- Bookmarks: **Bookmark** appears only on caption entries ("Bookmark caption at 0:09 to 0:14"); it opens an inline form with an optional label (focus in the field; Cancel returns focus to the button; Save moves focus to the entry). Bookmarked entries show "Bookmarked: <label>" and **Remove bookmark**; a **Bookmarks** list offers **Go to caption** and **Remove bookmark**. Added/removed confirmations are polite status text; failures are visible text.
- Archive rules: `addBookmark` flushes the active session first (the Dexie repository checks the stored document), then accepts only an existing `caption` block. A provisional segment's would-be ID and gap IDs return `not_bookmarkable`; a missing document `not_found`; a bad label `invalid_label`. `removeBookmark` removes only a bookmark of that document and is idempotent.

**Recovery determinism (C-13):** `selectRecoveryWindow`/`recoveryBoundary` are generic over `RecoveryItem {id, kind, range}`; `recoveryItemsFromDocument` maps saved caption and gap blocks to the same items. The live recovery view is unchanged (Task 9 boundary and inclusive edges). Known limit: the live view carries the latest 200 entries, so the live window would be incomplete only if more than 200 finalized entries fell inside 45 s.

**Dependencies:** `fake-indexeddb` `^6.2.8` added to Captions dev dependencies at the lockfile version (`pnpm install --offline`, 3 importer lines in `pnpm-lock.yaml`).

**Tests** (Captions 21 files / 201 tests, was 18 / 178)
- `tests/transcript-archive.test.ts` (fake-indexeddb, fake timers, real Dexie repositories, real coordinator): provisional-only changes schedule nothing; finals coalesce into exactly one save at 1,000 ms and none at 999 ms; saved blocks exclude provisional text; URL query/fragment stripped and title format; Stop flushes without the timer and keeps `createdAt` and block IDs; reconnect exhaustion flushes caption and gap; a failing `put` sets `persistence_error`, capture keeps streaming and publishing, no transcript text in diagnostics, the next final recovers and clears the issue; placeholder source and generic title; restart simulation with a new storage and archive instance listing completed and interrupted sessions and opening the interrupted one; bookmark on an active session before its delayed save, surviving a restart, then removal; refusal of provisional, gap, unknown-document and over-long-label bookmarks; command replies through `handleArchiveCommand`; the same recovery window from the saved Dexie document as from the live transcript at inclusive edges with an explicit gap.
- `tests/archive-protocol.test.ts`: command and event schemas (missing request ID, oversized label, empty ID, duplicate block IDs, foreign bookmark, list cap, unknown failure) and the panel stale-response guard.
- `tests/transcript-library.test.tsx` (jsdom + axe): open/close focus, chronological entries with gap and time ranges, save-issue status, interrupted note, search count in a polite status with focus kept in the field, highlighted original-case matches, result activation focusing the entry, gaps excluded by default and included on request, recompute on update, bookmark form focus, label trimming, bookmark list actions; no axe violations (colour contrast disabled in jsdom).
- `tests/recovery-window.test.ts`: new property — for random finals, interims and gaps and any boundary, the window from `recoveryItemsFromDocument(toAccessibleDocument(state))` equals the live window and contains no provisional segment. Not flagged as a PBT task in the spec tooling, so no PBT status was recorded.

**Automated evidence (2026-11-24, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Captions 21 / 201, Core 6 / 71, Speech gateway 4 / 102, Browser 4 / 39, UI 3 / 17.
- `pnpm build`: exit 0; manifest permissions unchanged (`activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`; host `http://127.0.0.1:8787/*`).
- `git diff --check`: exit 0.

**Not verified:** a real browser or extension restart (simulated only by reopening the Dexie database and a new archive instance on the same fake-indexeddb and storage area), IndexedDB in a real MV3 service worker, the panel views at 200 %/400 % zoom, VoiceOver/NVDA announcement of search counts and bookmark status, axe in a real browser, and storage use over a 20-minute session. Saved transcripts cannot be deleted from the panel yet.

### 2026-11-24 — Task 12 controlled media time mapping

**Scope:** demo media with documented rights, observation of the one demo video, mapping epochs, mapped finalized captions, keyboard-operable source navigation with disabled explanations, and the recovery-window action for the first mapped caption (C-9, C-11, C-13). Not included: export (Task 13), general HTML5 or third-party players, navigation from completed transcripts. No browser run was performed.

**Demo media and rights** (`apps/demo/CONTENT-RIGHTS.md`, `apps/demo/scripts/generate-media.sh`)
- `apps/demo/public/media/lesson.webm` (1,041,612 bytes, 90 s, VP9/Opus) is synthesized entirely by FFmpeg 9.0.2 from its `testsrc2` pattern (shows a running clock, useful to check navigation by eye) and an `aevalsrc` tone formula (220 Hz, 2.5 s on / 1.5 s off). No voice, recording or third-party clip, so it is project work under MIT. Two runs produced the same SHA-1 (`8776e3a8…`).
- Deviation from the suggested narration: macOS `say` output was **not** committed. The licence text quoted publicly excludes publishing or redistributing System Voice output in a public-sharing context, and the project has not had this reviewed. `generate-media.sh --local-narration` writes a git-ignored `lesson-narrated.local.webm` for local testing with a real speech provider (`?narration=local`). Consequence: the committed track gives captions only with the fake provider. **Open item for Task 15:** record the narration in a team member's own voice under MIT/CC0, or judge with the fake provider.
- The demo page (`apps/demo/src/index.ts`) has one `<video data-captions-demo-media controls>` that reflows (`max-width: 100%`). Vite now runs on the fixed origin `http://127.0.0.1:5173` (`strictPort`, `vite.config.ts`). `pnpm --filter @accessibility/demo build` copies `media/lesson.webm` into `dist/`.

**Permissions decision:** `scripting` added; no host permission and no manifest content script. `entrypoints/media-observer.content.ts` uses WXT `registration: "runtime"` without `matches`, so WXT adds no host permission. When a session reaches `streaming`, the service worker reads the captured tab URL (activeTab) and injects the observer with `scripting.executeScript` only when the origin is `http://127.0.0.1:5173` or `http://localhost:5173` (`src/media/demo-origin.ts`). The content script checks the origin again. A static content script would need a standing host permission for those origins. Built manifest: `"permissions":["activeTab","tabCapture","offscreen","sidePanel","storage","scripting"],"host_permissions":["http://127.0.0.1:8787/*"]`.

**Protocol (v1, Zod-validated at every receipt)**
- Content script ↔ service worker over one port `captions-media` (`src/protocol/media-messages.ts`): `media.observe`, `media.seek {requestId, mediaSeconds}`, `media.release`; `media.state {seq, state}`, `media.unavailable {seq, reason}`, `media.seek-result {requestId, outcome}`. The bridge (`src/background/media-bridge.ts`) accepts a port only from this extension, in the session's tab, on a demo origin, and only once per session. A port disconnect (navigation, tab close) is a detach. A seek waits at most 2 s, then `no_response`.
- Panel ↔ service worker: `media.navigate {requestId, sessionId, blockId}` and the reply `media.navigation {requestId, blockId, outcome}` to the requesting port only. The panel never sends a media time; the coordinator maps the block from its own timeline, so a stale request cannot seek to an unmapped time.
- Offscreen → service worker: `offscreen.capture-clock {captureOriginEpochMs}`. Snapshots gain an optional `media {status: none | observing | unavailable | detached}`, and caption entries an optional `media` mapping. This replaces the design's single `media.epoch` message: epochs are computed in the service worker from raw reports, so no epoch crosses a boundary.

**Observation** (`src/media/media-observer.ts`): listens to `playing`, `pause`, `waiting`, `seeking`, `seeked`, `ratechange`, `ended` and `emptied`, plus one `observed` report on attach. Each report carries `Date.now()`, `currentTime`, `playbackRate` and whether media time is advancing (`!paused && !ended && !seeking && readyState >= HAVE_FUTURE_DATA`; `waiting`, `seeking`, `pause`, `ended` and `emptied` count as not advancing). `timeupdate` is not reported; the reports above are the epoch boundaries. Playback is never changed except by `seekMediaElement`, which sets only `currentTime` (clamped to the duration, refused before metadata) and never calls `play()` or `pause()`. A playing video keeps playing at the new time and a paused one stays paused.

**Time mapping** (`src/media/time-mapping.ts`, pure): epochs `{captureStartSeconds, mediaStartSeconds, playbackRate, endedAtCaptureSeconds?}`. Anything that is not advancing closes the open epoch. `playing`, a completed seek while playing, a rate change and a jump of more than 0.5 s from the prediction each start a new one. Zero-length epochs are dropped. `mapCaptureRange` returns `mapped` (media range = `mediaStart + (t − captureStart) × rate`) only when one epoch wholly contains the range. Deviation from the design's "or a defined set of intervals": no contiguous-set mapping, because adjacent epochs always differ in position or rate. Otherwise it returns `unmapped` with `no_media` (no observation, unavailable element, or after a detach), `before_capture` (started before observation began), `paused` (overlaps at most one epoch), `spans_epochs` (overlaps two or more) or `ambiguous` (after a backwards clock step, invalid values or more than 1,000 epochs). `src/media/media-session.ts` keeps raw reports (sequence-guarded, at most 5,000) until the capture origin is known, then folds them. A refined origin rebuilds the timeline.

**Clock alignment:** capture time is samples since the first AudioWorklet sample (Task 4). The offscreen controller estimates the wall-clock origin as `Date.now() − frameEnd × 1000` and keeps the minimum, which removes most delivery delay. It sends the first estimate with the first frame and one refined value after 2 s of audio if it improved by at least 5 ms. The content script stamps reports with `Date.now()` in the page. Both read the same OS wall clock. **Estimated, not measured, tolerance: ±0.25 s.** It is made up of the residual worklet-to-main-thread delay (a few ms), the 128-sample render quantum (about 3 ms at 48 kHz), event-handler latency in the page (ms) and the tab-capture pipeline latency between the media element and the captured stream (unmeasured, assumed under about 100 ms to 200 ms). A caption whose range ends within that tolerance of a pause or seek could therefore be mapped or unmapped wrongly, with a media error of at most the tolerance × rate. The UI shows whole seconds. A wall-clock step backwards makes the rest of the timeline `ambiguous`. Task 14 should measure the offset in the browser.

**Source representation:** in saved documents a mapped caption gets `sourceType: "media"`, `sourceUrl` = the sanitized demo page URL, and the **media** start/end seconds. Unmapped captions and all gaps keep `sourceType: "transcript"` with the **capture** range. Block IDs never depend on the source, so IDs and bookmarks stay stable when a mapping changes. The coordinator reports every timeline change to the archive (`TranscriptSink.mediaChanged`), which re-saves with the same 1 s coalescing. A caption that was mapped before a late pause report arrives becomes unmapped, keeping its ID. Live view entries and the recovery snapshot carry capture ranges plus the `media` annotation.

**Panel** (`src/captions/source-navigation.tsx`): with `media.status` `none` no control is shown, so other pages look exactly as before. Otherwise each final caption in **Final captions**, each caption and search result in the opened transcript of the live session, and the recovery view's single **Go to first mapped caption at m:ss in video** action use a native button. A disabled control is `aria-disabled`, linked by `aria-describedby` to a visible reason (for example "No video time: the video was paused, moved or changed speed during this caption." or "Video navigation works only while Captions is capturing the demo page."). Activation never moves focus. "Moving the video…" and then the result ("Moved the video to 0:11." or a failure reason) appear in a polite status in the section where the user acted. Only the reply to the latest request is applied. Media-sourced saved blocks show "Video 0:11–0:14".

**Tests** (Captions 25 files / 226 tests, was 21 / 201)
- `tests/time-mapping.test.ts`: units for pause, seek, rate change, drift, detach, the backwards clock and origin conversion. fast-check properties (300 runs each) over random play/pause/seek/rate sequences: (1) epochs are sorted, disjoint, positive-length, have positive rate, only the last is open, and none is open after a non-advancing report; (2) a range inside an epoch maps, the inverse returns the capture range, and the media duration equals the capture duration × rate; (3) a range straddling any epoch boundary (pause, seek or rate change) is never mapped. The first run of (2) failed on a zero-length range exactly at a shared boundary (counterexample: epochs `[0, 5e-7]` and `[5e-7, …)`, `a = b = 0`). The mapping correctly chose the earlier epoch, but the test inverted with the later one. The test now checks the inverse against a containing epoch. `update_pbt_status` refused the call because Task 12 is not a PBT task in the spec tooling, so no PBT status was recorded.
- `tests/media-observer.test.ts` (jsdom `<video>` stub): demo origins, exactly-one element, reports without any `play()`/`pause()` call, detach idempotence, seek clamping and the before-metadata refusal, media and panel schemas, content script ↔ bridge over in-memory ports (observe, seek, release, foreign tab or origin refused, unavailable element, page disconnect → detach and `no_response`).
- `tests/media-navigation.test.ts`: real coordinator. Attach on streaming, a report before the origin is applied later, a mapped caption and a caption across a pause, navigation only for the mapped caption, refusal of unknown, foreign and stopped sessions, a duplicate report dropped and reported, detach on Stop, unavailable and detached states, saved blocks `media` vs `transcript`.
- `tests/source-navigation.test.tsx` (jsdom + axe): enabled button and callback with focus kept, disabled explanation via `aria-describedby`, no controls without media, the not-live and unavailable texts, recovery first mapped caption only or its disabled explanation, library entries and search results, "Video m:ss" labels, no axe violations (colour contrast disabled in jsdom).
- `tests/offscreen-controller.test.ts`: capture-clock first estimate and single refinement. The overflow test's gap `seq` moved from 0 to 1.

**Automated evidence (2026-11-24 08:39 EET, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Captions 25 / 226, Core 6 / 71, Speech gateway 4 / 102, Browser 4 / 39, UI 3 / 17.
- `pnpm build`: exit 0. `apps/demo/dist/media/lesson.webm` is present. Captions output has `content-scripts/media-observer.js` (96.5 kB, mostly Zod) and the manifest above.
- `git diff --check`: exit 0.

**Known limitations:** navigation works only while the session that produced the caption is capturing the demo page. Completed transcripts show video ranges but offer no button, because the observer is released at Stop. Mapping is one-epoch-only, with the estimated ±0.25 s clock tolerance. There is no periodic drift check (no `timeupdate` sampling), so an unreported stall without a `waiting` event would go unnoticed. The interrupted-session note ("Captions after m:ss were not saved") and the saved-session summary take the largest block end, which mixes video and capture seconds for media-sourced blocks. `recoveryItemsFromDocument` treats media ranges of a saved document as capture ranges, so the Task 11 live-equals-saved recovery property holds only for unmapped documents; the app does not use the saved-document path. The committed demo track is not speech.

**Not verified:** any of this in Chrome or Edge: injection under the activeTab grant, the runtime content script on the demo page, real media events (including `waiting` during buffering), the measured clock offset, seeking a WebM served by Vite, focus and announcements with VoiceOver/NVDA, 200 %/400 % zoom of the demo page and of the panel with navigation controls, and a demo page reload during capture (expected: detached state).

### 2026-11-24 11:15 EET — Task 13 export to Reader

**Scope:** export of a finalized transcript to the shared transfer format, the recovery selection as the portable resume target, exclusions and a cross-application import check (C-10, C-12, C-13, SF-10). No browser run was performed.

**Where the bundle is built:** in the service worker. `TranscriptArchive.exportTranscript(documentId, resumeBlockId?)` (`src/transcript/transcript-archive.ts`) runs in the archive queue. For the active session it cancels the save timer and writes pending finals first, so a just-selected recovery caption is in the saved copy and bookmarks refer to stored blocks. It then takes the same document `open` returns: the active session as currently finalized from the coordinator state (so a failed save does not block export), or the stored document otherwise. The pure builder `buildTransferExport` (`src/transcript/transcript-export.ts`) calls core `createTransferBundle` with `sourceApp: "captions"`.

**Decisions**
- **Contents:** finalized `caption` and `gap` blocks with source URL, source type and range, as saved. Provisional text has no block. Bookmarks are exported only when their block is in the document (core would reject the whole bundle for a dangling one); omitted ones are reported as a count. **No preferences:** Captions' display settings are not the shared reading profile, and Reader ignores bundle preferences. Core copies allowlisted fields only.
- **Resume target:** the panel sends the recovery selection's `entryId`. Live entry IDs and saved block IDs are the same `captionBlockId(sessionId, segmentId)`, and the offscreen document has already rewritten generation-g segments to `c<g>:seg-N` (Task 10), so `<sid>:caption:c1:seg-1` maps 1:1 (tested through the real coordinator). After the flush, a block that is missing or is not a caption is left out and the reply says `resume: "unavailable"`; the panel states that the file has no resume point.
- **Order:** the persisted document order, which is capture order (Task 8), is exported unchanged. Mapped captions carry video seconds and the document no longer has their capture ranges, so there is nothing to re-sort by. Reader keeps the exported order for mixed time bases. **Known limitation:** a transcript in which every block is video-mapped (no gaps, no unmapped captions) and the user seeked backwards is re-sorted by Reader into video order, because Reader sorts single-time-base documents (Reader Task 8). Not changed here.
- **Size:** `MAX_EXPORT_BYTES` = 5 × 1024 × 1024 UTF-8 bytes, equal to Reader's `MAX_IMPORT_FILE_BYTES`. A larger bundle is refused with `too_large`.
- **File name:** `captions-<UTC export date>-<short title>.kiro.json`. The short title is the page part of the Captions title, accents removed, lower case, other runs replaced by one hyphen, at most 40 characters, "transcript" when empty. Only `a-z0-9-.` can occur (property-tested against `EXPORT_FILE_NAME_PATTERN`).
- **Download:** a Blob (`application/json;charset=utf-8`) and a temporary `<a download>` in the side panel (`src/captions/download-file.ts`); no `downloads` permission. The object URL is revoked after 10 s. A thrown error becomes `download_failed`. Manifest permissions are unchanged.

**Protocol v1 additions** (`src/protocol/runtime-messages.ts`): panel → worker `export.create {requestId, documentId, resumeBlockId?}`; worker → requesting port only `export.ready {requestId, documentId, fileName, json, resume: included | none | unavailable}` or `export.failed {requestId, documentId, failure}` with `EXPORT_FAILURES` (`persistence_error`, `storage_quota_exceeded`, `invalid_document`, `not_found`, `too_large`, `download_failed`). `export.ready` is validated again at receipt: file-name pattern, at most 5 MB as UTF-8, a valid core bundle from Captions for the named document, and a resume target exactly when `resume` is `included`. The panel's `export-requests.ts` applies only the reply to its latest request.

**Panel** (`src/captions/export-control.tsx`): native buttons **Export transcript to Reader** (live section; disabled until the current or last session has a final caption or gap), **Export selected moment to Reader** (recovery view, after the caption choices; disabled until a caption is chosen) and **Export to Reader** (opened saved transcript; disabled when empty). Disabled buttons use `aria-disabled` with a visible linked reason and do nothing. Activation never moves focus. "Preparing…" and the result are polite status text next to the button; failures go to an always-mounted `role="alert"` next to it.

**Cross-application check:** `fixtures/captions-export.kiro.json` is the exact output of the real export path (coordinator + archive + Dexie + protocol parse) for a fixed scenario: two finals, a dropped-audio gap, a bookmark, a reconnect-namespaced `c1:seg-1` final, provisional text still visible, and export from the recovery selection before the delayed save. The Captions test compares the file byte for byte (`UPDATE_GOLDEN=1` rewrites it). `apps/reader/tests/captions-golden-import.test.tsx` imports the same file through Reader's file input and checks block order, recording-time labels, the gap, the bookmark and **Continue from 0:12** moving focus to `session-1:caption:c1:seg-1`. Neither app imports the other.

**Tests** (Captions 28 files / 247 tests, was 25 / 226; Reader 14 / 146, was 13 / 144)
- `tests/transcript-export.test.ts`: eligible bookmarks and kept block order; resume included, missing and gap; the 5 MB limit at the exact byte boundary and UTF-8 counting; file names (accents, path segments, emoji, long and non-Captions titles) plus a fast-check property that every name matches the safe pattern; active-session export from the recovery selection with a namespaced resume target and flush before the timer; exclusion of provisional text, the stream credential, the tab URL query, audio sequence metadata and any key outside the bundle allowlist; completed-session export with and without an available resume target; `not_found`; the golden fixture. The property is not flagged as a PBT task in the spec tooling, so no PBT status was recorded.
- `tests/export-protocol.test.ts`: command and reply schemas (bad JSON, newer schema version, foreign document, Reader-sourced bundle, resume mismatch both ways, unsafe file names, over 5 MB in UTF-16 units and in UTF-8 bytes, unknown failure) and the stale-reply guard and notice texts.
- `tests/export-ui.test.tsx` (jsdom + axe): the three buttons, disabled explanations, callbacks with the namespaced resume block, focus kept on the button, status and alert text in the right section, no controls without a handler, no axe violations (colour contrast disabled in jsdom); `downloadTextFile` with an injected environment (link attributes, UTF-8 bytes, removal, delayed revoke, revoke on failure).

**Automated evidence (2026-11-24 11:15 EET, repository root)**
- `pnpm typecheck`: exit 0.
- `pnpm test`: exit 0. Captions 28 / 247, Reader 14 / 146, Core 6 / 74, Speech gateway 4 / 102, Browser 4 / 42, UI 3 / 17, Demo 1 / 4.
- `pnpm build`: exit 0; Captions manifest permissions unchanged (`activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`, `scripting`; host `http://127.0.0.1:8787/*`).
- `git diff --check`: exit 0.

**Not verified:** the download in a real Chrome/Edge side panel (whether `<a download>` from an extension side panel saves without a prompt, and the file name the browser keeps), importing the downloaded file in a real Reader install, message size of a large transcript over the runtime port, focus and announcement behaviour with VoiceOver/NVDA, and 200 %/400 % zoom of the new controls.

### 2026-11-24 14:30 EET — Task 14 — automated verification (partial)

**Status:** automated browser verification, soak and axe done; **Task 14 stays open** because the VoiceOver and NVDA checklists were not run and Edge is not installed. Full method and numbers: `docs/verification/2026-11-24-task14.md`; evidence in `docs/verification/2026-11-24-e2e/` and `docs/verification/2026-11-24-captions-soak.json`.

**Setup:** Google Chrome 158.0.8127.37 on macOS 26.6.2 (arm64), fresh temporary profile per run, both builds loaded with CDP `Extensions.loadUnpacked` over Playwright's pipe (`e2e/` workspace package, Playwright 1.64.1, `pnpm test:e2e`). The test starts the gateway (fake provider, runtime-generated access code, only its hash in the environment), a TCP proxy for the outage and the demo server, and stops them. Toolbar actions are `Extensions.triggerAction` (not physical clicks); keys are CDP key events; video control and the outage are scripted; the Reader file picker is filled with `setInputFiles`; zoom is CDP viewport emulation. `chrome.runtime.reload()` unloads a CDP-loaded extension in branded Chrome, so "restart" is a browser restart on the same profile.

**Results**
- Acceptance scenario (C-1–C-13 path, keyboard only inside the panel): passed; 5 of 5 runs after the fixes. Start → Active 113 ms; provisional 0.9 s and first final 2.8 s after Start (fake provider); reconnect with a visible gap; recovery frozen with the newer count rising and ≤ 0.25 px movement; export with the selected resume target; Reader import, Continue from and Play; Stop cleanup 2–33 ms; saved transcript and bookmark after a browser restart.
- axe-core 4.14.1 in the real browser (WCAG 2.0–2.2 A/AA + best practice, contrast included): 0 violations on Captions stopped/active/recovery/saved transcript and six Reader views.
- Zoom (emulated): no horizontal scrolling at 200 %/400 % in all views after the fix below.
- Soak: 1,200 s actual capture, 599 finals, 0 duplicates, 0 gaps, 0 reconnects, heap offscreen 6.75–9.63 MB, worker 3.26–28.54 MB, panel 7.54–11.17 MB, Stop cleanup 138–182 ms. A first attempt lost the side-panel connection after 720 s (cause unknown).
- Not measured: caption p95 latency (fake provider), audible playback, speech output.

**Defects fixed:** `4318a58` the recovery heading is scrolled into view instantly (the 2.4 s smooth scroll ended 43 px above the panel when provisional text changed height; this changes the Task 9 decision "smooth unless reduced motion"); `2fe44c1` the side panel reflows at 400 % (90 CSS px) without horizontal scrolling.

**Open findings:** focus falls to `<body>` after a successful access-code unlock (needs a focus-target decision); one unexplained media-observer detach and one Reader Play error in early runs, not reproduced since diagnostics were added.

**Still not verified:** VoiceOver, NVDA, Edge, physical toolbar click and keyboard access to the toolbar, Chrome's real zoom setting, service-worker suspension, reconnect exhaustion in the browser, representative users.

### 2026-11-26 — Hosted staging, CI and release test plan (unverified)

- Added a Render Blueprint for a static demo and a production-mode fake-provider gateway. It uses the fixed hosted extension ID, a generated credential secret, a prompted access-code hash and an explicit grant expiry. Free-plan sleep/restart behavior is recorded as a staging constraint; no Render account or service has been provisioned.
- Added a hosted Captions staging mode. It requires HTTPS gateway/demo origins and uses the stable extension key, while allowing the fake provider so the remote capture, WSS and Reader flow can be exercised without a Deepgram key. Judge mode still requires Deepgram.
- Gateway configuration now honors the platform PORT when SPEECH_GATEWAY_PORT is unset; an explicit gateway port retains precedence. The hosted process binds to 0.0.0.0 from the Render Blueprint.
- Added GitHub Actions checks for all workspace typechecks, unit/property tests, builds and the existing branded Chrome E2E suite. Run [45860737068](https://github.com/dmrvcodes/kiroween-accessibility-suite/actions/runs/45860737068) passed for `9eed61e6d83122ceb2b31ef5f1dfd6e6804ab163`, including the acceptance scenario and 200%/400% reflow checks. Render auto-deploy is configured to wait for passing CI checks, but the Render Blueprint has not been applied and no hosted test has happened because the Render account is not connected.
- Added a release validation plan covering cloud smoke, auth/protocol abuse, Captions recovery, Reader handoff, accessibility, failure injection, soak and closeout gates. No tests were run locally for this infrastructure update; do not mark Task 14/15 complete from the plan or workflow definition.

### 2026-11-26 — Post-audit release-readiness refactor (unverified)

**Scope:** resolve the two documented panel usability defects and prepare a separately configured judge build; this note does not close Task 14 or any unfinished Task 15 criteria.

- Successful access-code exchange now requests focus on the consent checkbox, the next required action. Captions uses `overflow-wrap: anywhere` so narrow layouts can shrink their min-content width while ordinary text still wraps at word boundaries. The recovery count has a fixed-width visual slot so updates do not move the frozen list; a narrow-screen list indent keeps gap rows inside the panel. Chrome CI passes the 200%/400% emulated reflow and recovery-stability checks; manual zoom and screen-reader validation remain open.
- Captions build settings now resolve the gateway origin, controlled demo origin and speech provider from public `WXT_*` variables. The `judge` mode requires HTTPS origins and the live Deepgram adapter; local builds retain loopback defaults and the deterministic fake provider. The manifest host permission is limited to the configured gateway origin.
- Credential-exchange and WebSocket route paths now live in the shared speech-protocol package. Judge builds embed a fixed public manifest key for direct installation and verify that it matches the documented extension ID. The gateway's development `.env.example` deliberately leaves its allowed-ID list empty; production deployment must set the judge ID explicitly.
- The pre-start disclosure distinguishes project audio storage from Deepgram's own data handling. Demo tooling accepts a user-owned local narration file and writes an ignored asset without regenerating the committed tone clip. Public narration still requires speaker consent and redistribution rights.
- Added a judge deployment runbook and build/package scripts. No host, provider key, grant or domain has been configured. Deepgram, remote deployment, clean-profile installation, Chrome/Edge behavior, screen-reader behavior and the changed responsive layout have not been checked. No typecheck, test, build or browser run was performed for this update.

### 2026-12-01 — Task 15 hosted staging smoke, phase 2 (blocked)

**Status:** Task 15 remains in progress. Packaging and hosted health checks passed, but the required clean-profile flow with a fresh grant did not reach credential exchange or WSS. Requirements exercised: C-1, C-2, C-3, C-6, C-9, C-10, C-11 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Loaded only `apps/captions/.output/chrome-mv3-staging` in Google Chrome 159.0.8154.33 with isolated profile `/tmp/kiroween-captions-staging-phase1.OUYPro`, using CDP `Extensions.loadUnpacked`. Chrome reported Captions ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, the documented permissions, only `https://kiroween-accessibility-gateway.onrender.com/*` as a host permission, and no manifest/runtime/startup errors or warnings.
- Public runtime evidence matched hosted staging: the expected hosted gateway and demo origins, deterministic fake/sample provider disclosure and no localhost host permission. The hosted demo opened successfully.
- Safe hosted `/health`: HTTP 200, `status=ok`, `service=speech-gateway`, protocol version 1 and provider `fake`.
- **Blocker:** after closing the earlier panel and invoking the action on a new hosted-demo tab, a freshly opened side panel remained at “Checking caption access” for more than 15 seconds with the access field still present. An approved local plaintext code source existed, but no successful credential exchange or session credential was observed. No access code was retained in extension session/local storage or IndexedDB during the non-successful attempt. An overly broad source-discovery search exposed the code once in session tool output; it must be treated as compromised and rotated before another hosted run.
- Stopped at the staging defect without product source changes. Start was not reached; WSS, capture, provisional/final captions, recovery, media navigation and Stop cleanup were not tested. The final browser target check found no offscreen document.
- Keyboard evidence is limited to the CDP toolbar-action equivalent and initial focus on the panel `h1`. The 200%/400% checks were not run after the blocker.
- Cleanup passed: the isolated Chrome process stopped, zero Chrome processes still used the temporary profile, and that profile directory was removed. No deploy, hosted-config change, commit or push was performed.
### 2026-12-01 — Task 15 staging access initialization fix (retest pending)

**Status:** Task 15 remains in progress. The hosted staging blocker is fixed and automated verification passed; the clean-profile credential/capture scenario has not resumed. Requirements addressed: C-1, C-2, C-3, C-6, C-11 and C-12. Updated evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Root cause: the panel depended on one unsolicited connect-time `access.snapshot`. There was no listener-ready handshake, acknowledgement, retry or startup deadline, so a missed/rejected snapshot left the panel's access value `null` and **Checking caption access** visible forever. A storage read failure was also indistinguishable from a missing credential.
- Fix: the panel attaches listeners before sending the validated `panel.initialize` command; the worker answers with fresh session/archive/access snapshots. A five-second watchdog and typed `access_initialization_failed` state make connection, message and browser-session-storage failures actionable and locked. Valid stored, non-expired credentials still unlock from the worker snapshot. Credential validation, expiry and explicit exchange rules are unchanged; there is no automatic exchange.
- Regression: deterministic dropped-initialization-response coverage plus listener-before-request and deadline-cancellation coverage in `tests/panel-connection.test.ts`; storage failure and protocol coverage in `tests/access.test.ts`.
- Verification passed: focused 3 files / 25 tests; Captions typecheck; root `pnpm typecheck` (8 projects), `pnpm test` (62 files / 640 tests), `pnpm build` (4 projects), and `git diff --check`.
- `pnpm build:staging` passed using the existing ignored local staging environment without displaying it. Public checks passed for stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, minimum Chrome 116, expected permissions, only the hosted gateway host permission, hosted gateway/demo and fake-provider settings, presence of the startup fix, and absence of six server-only secret markers. No package, deploy, hosted request or push occurred.
- Google Chrome 159.0.8154.33 now waits at `chrome://extensions/` with fresh profile `/tmp/kiroween-captions-staging-retest.8QuXIu`. No extension is loaded and no loading mechanism was invoked. Stop before **Load unpacked** is preserved.
- The previously exposed old access code still requires external rotation before credential testing. Its value was not read in this phase.

### 2026-12-01 — Task 15 reconnect-loop deadline fix (third retest pending)

**Status:** Task 15 remains in progress. The second staging retest exposed a reconnect-loop defect in the access initialization deadline. The implementation and automated gates now pass; no extension was loaded during this fix phase. Requirements addressed: C-1, C-2, C-3, C-6, C-11 and C-12. Updated evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Authoritative second retest: the corrected staging extension loaded, but the side panel still showed **Checking caption access** at 5 seconds and at 28,585 ms. The access field and Unlock button existed, and the service worker had no reported startup error. No credential exchange, offscreen document, capture or WSS connection occurred.
- Confirmed root cause: `PanelConnection.onDisconnect` cleared the access watchdog and immediately reopened the port; the next open cleared and restarted the watchdog. Repeated disconnect/reconnect cycles could postpone the five-second deadline forever. The earlier test covered one dropped response on a stable port, not repeated disconnects.
- Fix: the deadline starts only on the first open attempt and survives reconnects. A valid access snapshot from any later port or `close()` cancels it. Expiry publishes one `access_initialization_failed` view even between ports, and later disconnects cannot restart the deadline. One injected 100 ms reconnect timer prevents synchronous recursive spinning while preserving view-only reconnect behavior; it never starts capture.
- Diagnostics: fixed local messages distinguish a port disconnect before an access snapshot from a connected port that reaches the deadline without one. Arbitrary platform error text and payload values are not logged. Sender validation and service-worker security are unchanged.
- Regression: deterministic fake-clock coverage for repeated disconnects, later-port success, close cancellation, connection exceptions, exactly-once failure and timer/reconnect cleanup in `tests/panel-connection.test.ts`.
- Verification passed: focused 1 file / 6 tests; root `pnpm typecheck` (8 projects), `pnpm test` (62 files / 644 tests), `pnpm build` (4 projects), and `git diff --check` before documentation updates.
- `pnpm build:staging` passed using the existing ignored staging-local environment without displaying it. Public checks passed for stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, minimum Chrome 116, expected permissions, only the hosted gateway host permission, hosted gateway/demo and fake-provider settings, the reconnect-deadline fix, and absence of six server-only markers.
- The previously exposed old access code remains blocked. It was not read or used. No hosted request, credential exchange, WSS, capture, package, deploy or push occurred in this phase.

### 2026-12-01 — Task 15 third staging retest (blocked)

**Status:** Task 15 remains in progress. The built staging extension still fails the bounded access-initialization requirement. Requirements checked: C-1, C-3, C-6, C-11 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Loaded only `apps/captions/.output/chrome-mv3-staging` through CDP `Extensions.loadUnpacked` in Chrome 159.0.8154.33 with isolated profile `/tmp/kiroween-captions-third-retest.XPaxzC`. Captions had stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, expected permissions, only the hosted gateway host permission, a running service worker and zero extension-card manifest/runtime errors or warnings.
- Used empty loopback HTTP pages and CDP `Extensions.triggerAction`; no hosted demo or health request was made. First open, same-tab reopen and second-safe-tab open remained at **Checking caption access** through 5,508 ms, 5,509 ms and 5,520 ms. The access field and Unlock button remained present.
- Count-only instrumentation observed one port with valid extension sender ID/origin and one immediate disconnect per opening, zero sender-validation rejects and zero reconnects. All fixed initialization-diagnostic counts were zero. The background sender validation did not reject these ports.
- Root cause in the exercised integration path: React `StrictMode` runs the effect cleanup and setup again. Cleanup calls `close()` on the memoized `PanelConnection`; `close()` permanently marks it closed and cancels the deadline. The second setup calls `open()` on that same closed instance, so no reconnect or timeout can occur. The unit tests do not mount this StrictMode path.
- Locked-UI checks passed: initial `h1` focus, Tab to access field then Unlock; no horizontal overflow at emulated 200% (`clientWidth=180`, `scrollWidth=180`) or 400% (`clientWidth=90`, `scrollWidth=90`).
- Safety checks: no code was accessed or entered; storage had no credential or access-code-named key; zero offscreen contexts/targets, capture entries, hosted requests and WebSocket creations. The blocked old code remains compromised and unused.
- Cleanup passed: zero Chrome processes used the approved profile, the profile and temporary harness were removed, and no hosted resource, product code, package, deploy, commit or push was created. Task 15 was not marked complete.

### 2026-12-01 — Task 15 StrictMode panel lifecycle fix (fourth retest pending)

**Status:** Task 15 remains in progress. The third staging retest root cause is fixed and automated gates pass; no extension was loaded and no hosted flow resumed in this phase. Requirements addressed: C-1, C-2, C-3, C-6, C-11 and C-12. Updated evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Authoritative third retest: staging loaded with the stable ID, expected manifest and a healthy service worker, but first open, same-tab reopen and second-tab open all stayed at **Checking caption access** through about 5.51 seconds. Every open made one sender-valid port that disconnected immediately, with no reconnect, sender rejection, initialization diagnostic, hosted request, credential exchange, WSS connection or capture.
- Root cause: React `StrictMode` runs the side-panel effect as setup → simulated cleanup → setup. The first setup called `open()`, cleanup called permanent `close()` and cancelled the access deadline, and the second setup called `open()` on that same memoized closed instance. The old guard returned immediately, so no second port, initialization request or deadline existed.
- Fix: a deliberate `open()` after `close()` now starts a fresh view lifecycle on the same instance. It resets only the access-initialization lifecycle, creates one fresh port and deadline, attaches listeners and posts `panel.initialize`. `close()` still disconnects the current port and cancels access/reconnect timers. Message and disconnect callbacks are accepted only from the current port, and `send()` cannot revive a closed connection without a prior deliberate `open()`.
- Regression: deterministic coverage for exact `open(); close(); open();`, second-lifecycle timeout, stale first-port message/disconnect callbacks, second-port access success and closed-send behavior. A React `<StrictMode>` component test exercises the Root-like memo/effect hook and proves the second port makes access non-null. The earlier reconnect-storm deadline and cleanup cases remain green.
- Verification passed: focused 2 files / 11 tests; root `pnpm typecheck` (8 projects), `pnpm test` (63 files / 649 tests), `pnpm build` (4 projects), and `git diff --check` before documentation updates.
- `pnpm build:staging` passed using the existing ignored staging-local environment without displaying it. Public checks passed for stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, minimum Chrome 116, expected permissions, only the hosted gateway host permission, hosted gateway/demo and fake-provider settings, and absence of six server-only markers.
- No secret file or access code was inspected. No Chrome extension load, hosted request, credential exchange, WSS, capture, package, deploy or push occurred. The compromised old code remains blocked and unused.

### 2026-12-01 — Task 15 fourth staging retest (access fix passed)

**Status:** the bounded access-initialization retest passed. Task 15 remains in progress because the old access code is compromised and a rotated fresh grant is still required for the full hosted flow. Requirements checked: C-1, C-3, C-6, C-11 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Loaded only `apps/captions/.output/chrome-mv3-staging` through CDP `Extensions.loadUnpacked` in Chrome 159.0.8154.33 with isolated profile `/tmp/kiroween-captions-fourth-retest.RzksI3`. Captions had stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, the expected manifest and permissions, one hosted gateway host permission, one running service worker and zero extension-card manifest/runtime errors or warnings.
- Used two empty loopback HTTP pages and CDP `Extensions.triggerAction`. No hosted request was made. The access snapshot resolved before the first DOM observation: first safe tab was locked by 130 ms and confirmed by 154 ms; same-tab reopen by 99/112 ms; second safe tab by 65/78 ms. All remained normally locked at 5,604–5,605 ms with the field and **Unlock captions** button present.
- Each opening produced two sender-valid ports and one expected StrictMode cleanup disconnect, with zero rejected senders and zero delayed reconnects. All fixed initialization-diagnostic counts, other extension errors, warnings and uncaught exceptions were zero. Remaining locked beyond 5.5 seconds confirmed that old-port callbacks did not alter the current view.
- Safety checks used counts only: session/local storage each had zero entries, zero credential-named keys and zero access-code-named keys; offscreen contexts/targets, capture entries, active captures, WebSocket creations and hosted requests were all zero. No stored value, code or secret file was read.
- Keyboard order passed: `h1` → access-code field → **Unlock captions**; the field stayed empty and nothing was submitted. Emulated 200% (`180/180`) and 400% (`90/90`) widths had equal client/scroll widths and zero overflowing elements.
- Cleanup passed: zero Chrome processes used the approved profile, the profile and temporary harness were removed, and no product source, package, deployment, hosted configuration or push was created. Full fresh-grant hosted credential, WSS, capture, captions, recovery, navigation, export and Stop cleanup remain blocked pending code rotation.

### 2026-12-01 — Task 15 staging access-code rotation

**Status:** staging rotation and safe health verification passed. Task 15 remains in progress; the full clean-profile hosted flow is pending extension load. Requirements prepared for verification: C-1, C-2, C-3, C-6, C-9, C-10, C-11 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Confirmed the exact staging target as public service `kiroween-accessibility-gateway` at `https://kiroween-accessibility-gateway.onrender.com`, with provider `fake` and the expected protected staging configuration. No production target was accessed.
- Generated a new random code/hash pair through the existing gateway CLI without terminal output. Replaced the approved local plaintext entry and updated only the staging `SPEECH_GATEWAY_ACCESS_CODE_HASHES` variable. The provider, extension allowlist, credential secret, expiry, quotas, origin, branch and code remained unchanged.
- Render applied a configuration restart to the same live commit `e9b39ca01a5623e03a7a93c6639eda5d608bae5d`; no application code was deployed. Post-rotation health returned HTTP 200 with `status=ok`, `service=speech-gateway`, protocol version 1 and provider `fake`.
- `.env.render-staging.local` is mode `0600`, Git-ignored, untracked and absent from status. The compromised prior plaintext entry was replaced without exposing either old or new values.
- The existing `apps/captions/.output/chrome-mv3-staging` artifact remains current and was not rebuilt. Public checks passed for the stable ID, Chrome 116 minimum, exact hosted gateway permission and configuration, fake-provider presentation and absent server-only secret markers.
- No credential exchange, WSS connection, extension load, capture, package, production change or push occurred. The fresh-grant capture, captions, recovery, navigation, export and Stop-cleanup flow remains pending.

### 2026-12-01 — Task 15 full hosted staging smoke after rotation (blocked)

**Status:** Task 15 remains in progress. Load/startup and the stable locked view passed, but the keyboard credential step did not unlock and produced no observable credential-endpoint HTTP status. The run stopped before Start, WSS or capture, with safe code `exchange_failed`. Requirements checked: C-1, C-3, C-6, C-11 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Used only Chrome 159.0.8154.33, the exact approved profile `/tmp/kiroween-captions-staging-rotation.iYdQzw` and `apps/captions/.output/chrome-mv3-staging`. The prepared process was verified and closed, then relaunched on the same profile with extension debugging enabled. CDP `Extensions.loadUnpacked` loaded Captions with stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`; `Extensions.triggerAction` invoked the toolbar action. No normal profile or other extension directory was used.
- Manifest/startup passed: expected permissions, only the hosted gateway host permission, one running service worker, 0 manifest/runtime errors or warnings on the extension card, and 0 attached-context startup errors, warnings or exceptions. Hosted runtime checks confirmed the documented demo origin, video element and deterministic sample-provider disclosure.
- Access initialization passed: focus began on the `h1`; the normal locked view was present at 272 ms, resolved as non-checking by 275 ms and remained stable for another 6,583 ms through StrictMode.
- The approved rotated plaintext was read only inside the harness from `.env.render-staging.local`, typed through keyboard events and never printed, hashed, returned or written. Keyboard order reached heading → access field → Unlock, then Enter activated Unlock. The panel did not reach active access within 15 seconds, and the attached service-worker observer recorded no HTTP status for the credential endpoint. Safe outcome: `exchange_failed`; no response body was inspected.
- The required stop boundary was honored: no consent/Start, capture request, WSS, offscreen document, caption event, recovery, navigation, panel-reopen, Stop, export or restart-persistence scenario was attempted. Credential shape, field clearing, post-unlock consent focus and extension-storage plaintext absence therefore remain unverified for this attempt.
- Locked-view accessibility evidence passed: real-browser axe had 36 passes, 0 violations and 0 incomplete checks. Emulated 200% (`scrollWidth=clientWidth=180`) and 400% (`scrollWidth=clientWidth=90`) had 0 overflowing elements. Active/recovery/stopped scans were blocked.
- Cleanup passed: Chrome closed, zero processes remained for the approved profile, the profile and temporary harness were removed, and no download, screenshot, transcript or secret artifact was retained. No product source, package, deployment, hosted configuration or push changed.
- Remaining Task 15 work: diagnose the missing extension credential HTTP outcome and repeat the fresh-grant hosted path. A later fake-provider staging pass would still leave judge/Deepgram verification, Edge installation and the production judge package outstanding, so Task 15 must not be marked complete from staging alone.

### 2026-12-02 — Task 15 hosted credential-exchange diagnosis (grant mismatch)

**Status:** Task 15 remains in progress. The direct diagnostic exchange failed safely, so no product or hosted configuration was changed and no second rotation was attempted. Requirements checked: C-3 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Verified a clean repository at `92bc519754384929908ed6d16a0eef600f9b6c4f` before diagnosis. Read the staging runbook, shared credential contract and gateway route/configuration. The approved ignored local source was mode `0600`; only its variable names were displayed.
- A one-use Node script outside the repository loaded the replacement plaintext in-process and made exactly one direct `POST /v1/session-credentials` with the stable extension origin. Safe result: HTTP 401, invalid success schema, no protocol version, no credential, no expiry and `invalid_access_code`. The response body and plaintext were not printed, logged, hashed, stored or returned; the script was deleted.
- Read-only Render API checks returned HTTP 200 and confirmed the expected service, stable extension allowlist, fake provider, configured access hash and future grant expiry. The safe app log recorded `invalid_access_code` at `2026-12-02T08:51:41.060539501Z`. No request body, grant ID, hash, code or credential was inspected or retained.
- Conclusion: HTTPS routing and origin acceptance work, but the approved local replacement plaintext does not match the hosted hash accepted by the running grant. The evidence cannot determine which side became stale without a prohibited comparison. The earlier panel run's missing HTTP observation remains unresolved; another browser retest is blocked until a corrected pair is separately authorized.
- Reviewed the existing keyboard E2E unlock path and raw CDP helper. The next temporary harness will retain only field nonempty/coarse-length, DOM submit observed, runtime port message types, access snapshot transitions and credential-route fetch start/status from a CDP `Network` domain attached directly to the service-worker target. Product code will remain unchanged.
- No Chrome extension was loaded, no WSS connection was opened, no offscreen document or capture request was created, and no deployment, package or push occurred.
- Google Chrome 159.0.8154.33 now waits at `chrome://extensions/` with fresh isolated profile `/tmp/kiroween-captions-credential-retest.gE1WIx`. Its launch has no extension-load/debugging flag, profile inspection found zero unpacked extensions and no load mechanism was invoked. Stop before **Load unpacked** is preserved until the grant pair is separately corrected.

### 2026-12-02 — Task 15 staging grant applied with deploy-only

**Status:** the saved staging grant was applied and its direct HTTPS exchange passed. Task 15 remains in progress pending the clean-profile extension UI smoke. Requirements checked: C-3 and C-12. Full redacted evidence: `docs/verification/2026-12-01-hosted-staging-smoke.md`.

- Preflight confirmed the documented public staging target and origin, fake provider, stable extension allowlist, one future-dated saved grant whose hash matched the approved ignored plaintext, the expected live commit and last successful build, and no active deployment.
- Sent exactly one authorized Render `deploy_only` request. It was accepted and reached `live` using the last successful build on the same commit, with no rebuild, cache clear, production change, provider change, code change or other environment change.
- Post-deployment health passed with HTTP 200, `status=ok`, service `speech-gateway`, protocol version 1 and provider `fake`.
- Sent exactly one direct credential request with the stable extension Origin and approved rotated plaintext. It returned HTTP 201 with a valid success schema, a present short-lived credential and future expiry. The credential was discarded immediately; no WSS connection or capture followed.
- Render application evidence contained exactly one `issued` credential outcome and no rejected outcome in the deployment window. Postchecks confirmed the live commit remained unchanged, one configured grant, grants authorizer, fake provider and exact stable allowlist.
- No secret value, request/response body, hash, credential, grant identifier or internal service/deploy identifier was retained. Temporary scripts and state were removed after verification.
- Google Chrome 159.0.8154.33 is waiting at `chrome://extensions/` with new isolated profile `/tmp/kiroween-captions-grant-ui.tCOBQv`. No extension-load/debugging flag was used, profile inspection found zero unpacked extensions, and no load mechanism was invoked. Stop before **Load unpacked** remains in force for the next UI phase.

### 2026-12-02 16:47 EET — Task 15.c gateway wake loop not started by cutoff

**Status:** Task 15.c was not started because the required preflight time check returned `2026-12-02 16:47:01 EET`, after the 12:00 Europe/Kyiv cutoff. Task 15 remains in progress and no Task 15.c checkbox was marked complete.

- No gateway-wake source, protocol, UI, coordinator, background, configuration or test changes were made.
- The existing part-B fallback remains intact: access-code submission still performs its single direct credential exchange, and explicit Start still reads the stored credential before requesting tab capture and opening the offscreen gateway stream.
- No focused tests, property tests, typecheck, root test suite, build, staging build, hosted request, browser smoke, deployment or push was run. All Task 15.c implementation and verification gates remain unverified.
- The existing hosted smoke and manual checks remain pending; no secret or hosted configuration was inspected or changed.

### 2026-12-02 — Task 15.a gateway opening deadline

**Status:** Task 15.a is implemented and passes automated verification. Task 15 remains in progress; 15.b (client timers and copy) and 15.c (gateway wake loop) are not started. Requirements: C-3 and C-5 (spec), C-5 and C-12 (gateway code).

- Root cause: `StreamSession` armed the 5 s configure deadline at socket open and cancelled it only at `stream.ready`. The deadline kept running while authorization, slot reservation and provider open were in progress, so a provider open slower than about 5 s ended as `not_configured` ("stream.configure was not received in time."). That also masked the Deepgram adapter's own 10 s `open_timeout`.
- Change: `GatewayLimits.openingTimeoutMs` is 12,000 ms in `DEFAULT_LIMITS`. It is a fixed default, not an environment variable, so deployment configuration cannot break the timer order. When `#configure` enters `opening`, it cancels the configure deadline and arms the opening deadline in the same deadline slot. On expiry the stream ends with `provider_unavailable` "The speech provider did not start in time." and close 1011. `#admit` cancels the deadline at ready, `#finish` cancels it on every other end, and the existing late-open check closes a provider that opens after the deadline exactly once. The lifecycle comment and the gateway README protocol section describe the handoff.
- Timer contract (design, "Stream startup deadlines"): Deepgram open 10 s < gateway opening deadline 12 s < client ready wait 18 s. The Captions client still uses `GATEWAY_READY_TIMEOUT_MS = 5000` until 15.b, so a provider open longer than about 5 s still fails on the client as `socket_failed` (`ready_timeout`).
- Spec: C-3 gained the cold-start criterion, C-5 gained the provider-opening, opening-deadline and client-wait criteria, design gained the timer contract and the Render free-plan context, and Task 15 gained sub-items 15.a–15.c.
- Pre-fix evidence: the new Deepgram test failed on the unmodified gateway because the stream had already ended at 7 s with `{"kind":"gateway","reason":{"code":"not_configured","message":"stream.configure was not received in time."}}`. The 11.9 s, 12 s and late-open gateway tests also failed (`not_configured` or phase `ended`).
- New tests: `tests/deepgram.test.ts` checks that an upstream open after 7 s reaches `stream.ready`. `tests/gateway.test.ts` checks that a provider open at 11.9 s reaches `stream.ready`. With no open by 12 s, the client receives `stream.end` `provider_unavailable` and close 1011, grant `activeStreams` goes from 1 to 0, `scheduler.pending === 0`, and a second stream on the single process slot and grant reaches ready. A provider that opens after the deadline is closed exactly once. The opening deadline is cancelled on client disconnect, shutdown and provider open failure during opening; those three cases also passed before the fix and guard against timer leaks. All use the fake scheduler with no real sleeps.
- Verification passed: focused `deepgram.test.ts` + `gateway.test.ts` 2 files / 76 tests; gateway 4 files / 109 tests (was 102). Root `pnpm typecheck` exit 0 (8 projects); `pnpm test` exit 0, 63 files / 656 tests (core 74, demo 4, gateway 109, browser 42, UI 17, Captions 264, Reader 146); `pnpm build` exit 0 (4 projects); `git diff --check` exit 0.
- No hosted or browser run was done. No deployment, push, `render.yaml`, hosted-service, Chrome, secret-file or `apps/captions` change was made.

### 2026-12-02 — Task 15.b client timers and copy

**Status:** Task 15.b is implemented and passes automated verification. Task 15 remains in progress; 15.c (gateway wake loop) is not started. Requirements: C-3, C-5 and C-6.

- Ready wait: `GATEWAY_READY_TIMEOUT_MS` in `apps/captions/src/config.ts` is 18,000 ms (was 5,000). This completes the design timer contract: Deepgram open 10 s < gateway opening deadline 12 s < client ready wait 18 s. A slow provider now ends on the client with the gateway's typed `provider_unavailable` instead of a local `ready_timeout`. The comment also records that 18 s stays below Chrome's 30 s service-worker idle timeout, because the offscreen heartbeat starts only after `stream.ready`.
- Reconnect deadline decision: `RECONNECT_DEADLINE_MS` and `DEFAULT_RECONNECT_POLICY.deadlineMs` are 30,000 ms (were 20,000). Reasoning:
  - Enforcement: `#beginReconnect` arms one deadline timer at the loss. When it fires, `#exhaust` clears the backoff timer and aborts the pending attempt's `AbortController`. The gateway client rejects that attempt with `aborted`, which is ignored because the run is gone. Queued audio becomes a gap and the session ends with `reconnect_exhausted`. `nextReconnect` never schedules an attempt that would start at or past the deadline, so no later attempt can start. Each attempt's 18 s ready wait is separate, and the deadline cuts it short.
  - With the 20 s deadline, a first attempt that gets no answer (start 0.25–0.5 s, `ready_timeout` at 18.25–18.5 s) left the second attempt (start at most 19.5 s) about 0.5 s, so in practice only one attempt existed. With 30 s the second attempt keeps at least 10.5 s. When the first attempt ends with the gateway's `provider_unavailable` at its 12 s opening deadline, the second attempt keeps about 16.5 s minus connection setup. That fits another full 12 s opening deadline when setup takes about 2 s or less.
  - Four full ready waits need 75.75–79.5 s, more than 30 s. This is intended. Fast failures (refused or closed sockets) exhaust by attempt count, with all four attempts started within 3.75–7.5 s plus their failure time. Slow failures exhaust by the deadline. Reconnecting never lasts longer than 30 s after the loss.
  - Gaps: the replay window is the audio queue bound (5 s / 512 KiB), which does not depend on the deadline. A longer reconnect makes `connection_lost` gaps longer and shows them later. A restore at 30 s gives a gap of about 25 s of outage audio instead of about 15 s, and exhaustion reports the whole outage. Gap correctness does not change: every dropped frame is in exactly one merged gap, replayed frames are in none, and memory stays bounded by the queue. Stop still cancels the timers and the pending attempt at once.
  - Test impact: no gap, replay or cleanup assertion changed. `offscreen-reconnect.test.ts` has its own policy fixture with a 20 s deadline that no expectation depends on (the deadline test uses 1 s), and it passed unchanged. In `reconnect-policy.test.ts`, two expectations encoded the old constant. The deadline-exhaustion example at 19,600 ms is now `deadlineMs − 400`. The property's `now` range up to 30,000 ms no longer reached past the deadline and is now up to `deadlineMs + 10,000`.
- Copy, old → new:
  - `socket_failed` (`src/captions/session-view.ts`): "Captions could not reach the caption gateway, so capture was stopped. Make sure the local gateway is running, then choose Start captions again." → "Captions lost or could not open its connection to the caption service, so capture stopped. The service may be starting after a quiet period: wait a minute, then choose Start captions again." This code also covers a ready timeout and gateway ends without their own code, such as `session_duration_exceeded`.
  - `gateway_unreachable` (`src/captions/access-view.ts`): "Captions could not reach the caption gateway to check the code. Make sure the gateway is running, then enter the code again." → "Captions could not reach the caption service. It may be starting after a quiet period: wait a minute, then choose Unlock captions again."
  - A grep of `apps/captions/src` and `entrypoints` found no other user-facing text that calls the gateway local or asks the user to start one. Strings that ask the user to update or check "the gateway" (`protocol_mismatch`, `invalid_response`, `reconnect_exhausted`) and the other "caption gateway" wording were not changed. The connecting status ("Starting: connecting to the caption gateway.") stays accurate during the longer wait and was not changed; a message that the service is starting belongs to 15.c.
- Access code (C-3): `captions-app.tsx` no longer clears the field on submit. The typed code stays in the field while it is checked and after any failed check, so a retry is one Unlock captions activation. A dedicated effect clears it when access becomes ready, at the same time as the form unmounts. The code is only React state and is never persisted. The existing consent-focus request after a successful unlock is unchanged.
- Docs: `docs/testing/release-validation-plan.md` now names the 4-attempt/30-second reconnect bound.
- Tests (Captions 31 files / 274 tests, was 264):
  - `gateway-connection.test.ts`: the ready wait is 18 s and longer than the gateway's 12 s opening deadline. The 12 s value is a documented literal, because Captions must not import `apps/speech-gateway`. With fake timers, the connection is still waiting at 17.9 s (socket open) and fails with `socket_failed` / `ready_timeout` at 18 s. A `provider_unavailable` end at 13 s arrives as a typed `gateway_end` loss, and the ready timer is cleared.
  - `reconnect-policy.test.ts`: the policy built from `config.ts` equals `DEFAULT_RECONNECT_POLICY`. One full ready wait fits after the longest first backoff, and a second attempt still starts with at least 10 s left. Four full waits do not fit in the deadline.
  - `session-view.test.ts`: the `socket_failed` text has no "local" and tells the user to wait and choose Start captions. No session failure text says "local".
  - `access.test.ts`: the new `gateway_unreachable` text, no "local" in any access text, and distinct texts across the session and access sets, which include both changed strings.
  - `captions-app.test.tsx`: the code stays after submit, while exchanging and after `gateway_unreachable` and `invalid_access_code`. Each retry is a single Unlock activation with the same code, and Unlock is ignored while exchanging. The field error for `gateway_unreachable` is linked to the field. When access becomes ready, the field unmounts and focus moves to the consent checkbox. When access later lapses, the field comes back empty. The existing socket-failure alert expectation now matches the new text.
  - Mutation check: with the component from `HEAD`, the keep-the-code test failed. With the clearing effect disabled, the clear-on-ready test failed.
- Verification passed, from the repository root: targeted Captions tests 7 files / 86 tests; `pnpm typecheck` exit 0 (8 projects); `pnpm test` exit 0, 63 files / 666 tests (core 6 / 74, demo 1 / 4, gateway 4 / 109, browser 4 / 42, UI 3 / 17, Captions 31 / 274, Reader 14 / 146); `pnpm build` exit 0 (4 projects; the built offscreen bundle has `18e3` and `deadlineMs:3e4`; manifest permissions unchanged); `git diff --check` exit 0.
- No hosted or browser run was done. `pnpm test:e2e` was skipped: it launches headed Google Chrome with both builds and has a 6-minute test timeout, so it is neither quick nor free of a Chrome run. Its reconnect step (6 s stall, then drop) does not depend on the ready wait or the deadline. No deployment, push, `render.yaml`, hosted-service, Chrome, secret-file or `apps/speech-gateway` change was made.

### 2026-12-02 — Task 15.c gateway wake loop and wording

**Status:** Task 15.c is implemented and passes automated verification. Task 15 stays in progress: the clean-profile hosted flow with a fresh grant, judge/Deepgram, Edge and the production package are still open. Requirements: C-3, with C-1, C-5 and C-6.

- Wake loop (`apps/captions/src/access/gateway-wake.ts`). The module is pure: fetch, clock, sleep and keep-alive are injected.
  - `probeHealth` sends one `GET /health` with `cache: "no-store"`. It aborts at its timeout or when the caller's signal aborts, and clears its timer and listener. It returns true only for a 2xx JSON body with `status: "ok"` and `service: "speech-gateway"`. An HTML page, another service, a non-2xx status, a rejected fetch or an abort returns false. It never throws.
  - `waitForGateway` sends a first probe with 3 s. When that succeeds it returns `ok` without `onWaking`, keep-alive or a pause. Otherwise it calls `onWaking` once, then repeats keep-alive, a probe of at most 8 s (never more than the remaining budget) and a 2 s pause. It stops at an answer, at the 90 s budget measured from the first probe, or on abort.
  - An abort before or during a probe or pause returns `aborted` at once, because every await is raced against the signal. A throwing probe counts as a miss. A failing pause ends the wait as `unreachable`, so retries never run without a delay. A failing clock also ends it, closed. The function never throws. Each probe and pause ends by the budget, so the wait lasts at most the budget when probes honour their timeout; the tests check the looser bound of budget + 8 s.
- Keep-alive decision: keep-alive starts before each retry probe and is not awaited. A thrown or rejected keep-alive goes to local diagnostics and is ignored, and the loop continues. It only resets the service-worker idle timer, and waiting for it could stretch the bounded wait.
- Budgets (`src/config.ts`): `GATEWAY_HEALTH_URL` is the base URL plus `/health`, resolved with `new URL`. The path is a local `GATEWAY_HEALTH_PATH` because `@accessibility/core/speech-protocol` has no health constant. First probe 3,000 ms, attempt 8,000 ms, pause 2,000 ms, wake budget 90,000 ms, pre-warm timeout 60,000 ms and pre-warm minimum interval 60,000 ms. The comment relates them to the 10 s < 12 s < 18 s contract and Render's 30–120 s wake: the wake loop covers the cold start before any stream exists, and the 18 s ready wait covers only provider opening once the gateway answers. The 8 s probe also stays below Chrome's 30 s limit for a pending fetch in a service worker.
- Unlock: `AccessController` takes an optional `ensureGateway(onWaking)`. It waits after `{ status: "exchanging" }` and before the single exchange. `onWaking` publishes `{ status: "exchanging", waking: true }`. After an answer the view returns to `{ status: "exchanging" }` ("Checking the access code.") while the exchange runs. Without an answer, or when the wait throws, Captions reports a safe diagnostic, sets `{ status: "none", reason: "gateway_unreachable" }` and does not exchange. Without the dependency nothing changes. `access-state.ts` and the access runtime schema gained an optional boolean `waking`. The panel shows "Starting the caption service. This can take up to a minute." in the existing polite status, keeps Unlock `aria-disabled` through the existing exchanging guard, and keeps the typed code (15.b).
- Start: the coordinator's optional port `ensureGateway(onWaking, signal)` runs after `getCredential()` returns a credential and before `getStreamId()`. A tab-capture stream ID expires within seconds, so it is never obtained before the wait.
  - State flag: an optional `waking` on the `requesting` phase, set once by the new `gateway_waking` event for the current session only and validated in the snapshot schema. The `connecting`, `stopping` and `failed` states that follow do not carry it. The session status shows the same starting text.
  - `#startCleanup` aborts the session's `AbortController`. Stop during the wait therefore requests no stream ID, starts no offscreen document and stops the session once; `start()` checks `#is(sessionId, "requesting")` after the await. Tab close takes the same cleanup path, but only Stop is tested. A wait without an answer ends with the typed `socket_failed`. Explicit Start stays the only trigger.
- Background wiring: `waitForGateway` with `probeHealth(fetch, GATEWAY_HEALTH_URL, …)`, `Date.now`, `createAbortableSleep` over `setTimeout`, and keep-alive `browser.runtime.getPlatformInfo()`, used for both Unlock and Start. Pre-warm: on `panel.initialize`, `createPrewarm` sends one non-blocking 60 s probe, with at most one in flight and at most one per 60 s. It changes no snapshot, state or view, and its result is ignored. No health body is logged. The Captions README host-permission row documents it.
- Wording: user-facing text says "caption service". Old → new:
  - Connecting status: "Starting: connecting to the caption gateway." → "Starting: connecting to the caption service."
  - New waking status for Unlock and Start: "Starting the caption service. This can take up to a minute."
  - `protocol_mismatch`: "Captions and the caption gateway use different protocol versions, so capture was stopped. Update the extension and the gateway to matching versions, then choose Start captions again." → "Captions and the caption service use different protocol versions, so capture was stopped. Update Captions to the latest version, then choose Start captions again."
  - `unauthorized`: "The caption gateway did not accept your caption access, …" → "The caption service did not accept your caption access, …" (rest unchanged).
  - `gateway_busy`: "The caption gateway is busy with other sessions, …" → "The caption service is busy with other sessions, …" (rest unchanged).
  - `reconnect_exhausted`: "Captions lost the connection to the caption gateway … Check your network and the gateway, then choose Start captions to begin a new session." → "Captions lost the connection to the caption service … Check your network, then choose Start captions to begin a new session."
  - `exchange_rejected`: "The caption gateway refused this request. …" → "The caption service refused this request. …" (rest unchanged).
  - `invalid_response`: "The caption gateway sent an unexpected reply. Enter the code again; if this repeats, update Captions and the gateway." → "The caption service sent an unexpected reply. Enter the code again; if this repeats, update Captions."
  - `credential_rejected`: "The caption gateway no longer accepts your caption access. …" → "The caption service no longer accepts your caption access. …" (rest unchanged).
  - Consent label: "I understand that this tab's audio will be sent to the caption gateway." → "I understand that this tab's audio will be sent to the caption service." The prefix that the e2e suite matches is unchanged.
  - Offscreen justification (`chrome-ports.ts`): "… and stream it to the caption gateway." → "… and stream it to the caption service."
  - Disclosure decision: C-1 requires the explanation that audio goes "through the project gateway", so the disclosure keeps that phrase. Its first paragraph now reads "through the project gateway (the caption service)" to connect it with the other text. The Deepgram sentence is unchanged.
  - A grep of `apps/captions/src` and `entrypoints` found no other user-facing "gateway". The remaining matches are diagnostics, comments, identifiers and the build-time URL error. `packages/ui/src/primitives/primitives.test.tsx` still uses the old consent label as a `CheckboxField` fixture; it is not Captions UI and was not changed. The e2e specs match only the consent prefix and "Active:", so they needed no change.
- Docs: design "Stream startup deadlines" gained a "Gateway wake loop" subsection. The Captions README gained a wake bullet, the pre-warm sentence in the host-permission row and an updated socket-failure checklist step.
- Tests (Captions 32 files / 308 tests, was 31 / 274):
  - `gateway-wake.test.ts` (new, 17 tests): configuration and health URL; probe true for a valid body and an uncached GET; false for HTML, another service, `status` other than ok, 503, 302, rejection and a synchronous throw; a hanging request aborted at 3 s with its signal aborted and no timer left; a caller abort during the body read. Loop: warm (one probe only); waking on the third probe (exact call order, keep-alive before each retry probe); never waking (`unreachable`, elapsed between 90 s and 98 s, every timeout ≤ 8 s, last probe cut to 7 s); abort during a probe and during a pause (`aborted`, no further probes); abort before start; contained failing callbacks. Abortable sleep; pre-warm gate (one in flight, one per 60 s, never throws).
  - fast-check properties with a virtual clock and the real `AccessController`. For any wake within the budget (up to 87.5 s, latency ≤ 0.5 s): exactly one exchange, made after the wake; the waking state appears exactly when the first 3 s probe missed; every probe timeout ≤ 8 s; elapsed ≤ budget + 8 s. For any wake beyond the budget: zero exchanges and `gateway_unreachable`, with the same bounds.
  - `session-coordinator.test.ts` (6 tests): call order credential → wait → stream ID → offscreen; a warm start is unchanged; the waking snapshot is published once; an unanswered wait gives `socket_failed` with no stream ID or offscreen start; no wait without a credential. Stop during a retry probe and during the pause, with the real loop and fake timers: no stream ID, no offscreen start, one `stopping` and one `stopped` snapshot, every request aborted, zero timers left, and no probe in the next 120 s.
  - `access.test.ts` (6 tests): one exchange after the wake with the exact view sequence; zero exchanges and `gateway_unreachable` for an unanswered or throwing wait; a second Unlock is ignored while waiting; the schema accepts `waking` true, false or absent and rejects non-booleans; the exact waking text; no user-facing session or access text contains "gateway" or the removed advice. The existing distinctness test covers all changed failure texts.
  - `captions-app.test.tsx` (2 tests): the waking access status, Unlock `aria-disabled`, the code kept and axe clean; the consent label and the waking session status, axe clean.
  - `session-view.test.ts`, `session-state.test.ts` and `runtime-messages.test.ts` (1 test each): waking and connecting status text; the `gateway_waking` reducer; the `requesting` schema flag. The `protocol_mismatch` expectation follows the new text.
- Verification passed, from the repository root: targeted Captions tests 7 files / 118 tests; `pnpm typecheck` exit 0 (8 projects); `pnpm test` exit 0, 64 files / 700 tests (core 6 / 74, demo 1 / 4, gateway 4 / 109, browser 4 / 42, UI 3 / 17, Captions 32 / 308, Reader 14 / 146); `pnpm build` exit 0 (4 projects; the Captions worker contains `/health` and `getPlatformInfo`, the panel contains the waking text and no "caption gateway", and manifest permissions are unchanged); `git diff --check` exit 0. `pnpm build:staging` exit 0, with no network use and no configuration printed: the staging worker resolves `GATEWAY_HEALTH_URL` from the configured HTTPS gateway origin, and its single host permission is that origin.
- No hosted or browser run was done. `pnpm test:e2e` was not run. No deployment, push, `render.yaml`, hosted-service, Chrome, secret-file or `apps/speech-gateway` change was made.

### 2026-12-02 23:30 EET — Task 15 hosted staging smoke of the 15.a–15.c build (passed, two defects)

**Status:** the hosted fake-provider path passed in a clean Chrome profile; Task 15 remains in progress. Requirements checked: C-1, C-3, C-5, C-6, C-9, C-11, C-12. Full redacted evidence: `docs/verification/2026-12-02-hosted-staging-smoke.md`.

- Extension built with `build:staging` from local `56846ca`; gateway is the deployed staging service (fake provider, without the local 15.a commit). Chrome 159.0.8154.33, temporary profiles, CDP-driven load and toolbar invocation; the project owner typed the access code.
- Passed: pre-warm woke the sleeping gateway in 17.4 s and 17.8 s; Unlock about 1.1 s with the code kept while checking and removed when ready; focus moved to consent; Start reached Active in 0.5–0.7 s with sample captions every 2 s and video-time buttons; Recover and Return focus behaviour; Stop released the offscreen document at once.
- Start after 16.6 min of gateway inactivity: probes aborted at 3.1 s and 11.2 s, the third answered at 13.2 s, then the stream ID, offscreen document and WSS 101 followed; three sample captions at 19.5 s. Tab capture worked after the wait.
- Defects: (1) with a panel open, Chrome restarts the service worker every 30 s and each new instance pre-warms again, so an open panel keeps the free gateway awake (worker restarts measured; the requests follow from code). (2) An empty `role="status"` region is drawn as a box in the recovery view.
- Not verified: the waking status text in a real panel (observer throttled while the window was in the background), Unlock-side wake, 15.a on the hosted gateway, Deepgram, judge build, Edge, screen readers.

### 2026-12-03 — Task 15.c pre-warm and empty-status fixes from the hosted smoke

**Status:** both smoke defects are fixed; Task 15 remains in progress. Requirements: C-3, C-6. Evidence: `docs/verification/2026-12-02-hosted-staging-smoke.md` ("Fixes on 2026-12-03").

- Pre-warm: `panel.initialize` now requires `reason: "open" | "reconnect"` (`runtime-messages.ts`). `PanelConnection` sends `open` for the first initialization of a view (also after a StrictMode close/open) and `reconnect` after a worker restart or a lazy reconnect from `send`; `background.ts` pre-warms only on `open`. Measured with the development build against a local counting server, panel open 100 s, no worker attachment: 4 worker instances and 4 `GET /health` before, 4 instances and 1 request after.
- Empty status: `.a11y-status:empty` in `packages/ui/src/primitives/primitives.css` draws no box while the live region stays in the DOM. Not re-checked in a browser.
- Tests: `panel-connection.test.ts` (open vs reconnect across three worker restarts, a lazy reconnect and a reopen), updated initialize expectations in `panel-connection*.test.*`, required `reason` in `access.test.ts`, `:empty` in `primitives.test.tsx`. Root `pnpm typecheck` exit 0; `pnpm test` exit 0, 64 files / 702 tests (Captions 309, UI 18); `pnpm build` exit 0; `git diff --check` exit 0.
- No hosted run, deployment or push.

### 2026-12-03 — judge-facing documentation

**Status:** documentation only. The Task 14 and Task 15 checkboxes are unchanged until release verification.

- Written: root `README.md` (rewritten for judges), `docs/development.md` (developer setup moved out of the README), `docs/skeleton.md`, `docs/kiro.md` and `docs/judging/devpost-draft.md`. Updated: `docs/judging/deployment.md` (current Render judging profile), `apps/captions/README.md` (Task 14–15 status, the local Deepgram run, the staging note after the Deepgram switch) and `apps/reader/README.md`.
- Recorded as not verified in those documents: the waking status text in a real panel (unit and jsdom tests only), the wake before Unlock, the hosted gateway with the Deepgram profile from `render.yaml`, Captions with Deepgram in the browser, screen readers, Edge and Windows. The 4 → 1 pre-warm measurement is described as made against a local counting server. The committed demo video has a test tone, so the documents say Deepgram has no speech to recognize on it until narrated media is published.
- No code, test, build, deployment, push, Render configuration change, browser run or hosted request.

### 2026-12-04 — judge docs updated for the no-code public demo

**Status:** documentation only. The Task 14 and Task 15 checkboxes are unchanged.

- Changed: `README.md` and `docs/judging/deployment.md`; `docs/judging/devpost-draft.md` was edited the same way but left uncommitted, because another editor changed it at the same time. They now describe the judge flow without an access code (consent, then Start; the extension requests a credential from the quota-bound public demo grant) and the narrated CC0 demo video. They also cite the 2026-12-04 hosted run in `docs/verification/2026-12-04-hosted-public-demo-browser.md` (Start to "Active" in 1.22 s, 37 finals, word error rate 15.0 %, finals 0.55 s median) and the shared limits from `render.yaml` (1 stream, 900 s per stream, 36,000 s of audio, counters in memory).
- Still recorded as not verified: a no-code Start on a cold gateway, the waking text in a real panel, the Release ZIP install, two parallel streams, video-time links and export with Deepgram captions on the hosted service, screen readers, Windows, Edge and testing with representative users.
- Found while writing, not changed here: `apps/captions/README.md`, `apps/speech-gateway/README.md` and `apps/demo/README.md` do not yet describe the public demo grant or the narrated default video, and the judge build's `concurrency_limit` and in-stream `quota_exhausted` texts still mention an access code (`apps/captions/src/captions/session-view.ts`).
- No code, test, build, deployment, push, Render configuration change, browser run or hosted request.

### 2026-12-04 — Task 14 — judge texts: pain-first framing, tuning-set label, held-out pending

**Status:** documentation only. No checkbox changed.

- Changed: `README.md`, `docs/judging/devpost-draft.md` and `docs/kiro.md`. The README and Devpost now open with the pain (a learner misses a sentence in a live web lesson and cannot get it back without stopping the lesson), then today's workarounds, then the answer: Recover missed moment, the searchable transcript in the browser and the export to Reader. Chrome's built-in Live Caption is described only as showing live text, followed by what Captions adds.
- The 15.0 % word error rate (21/140) is labelled as measured on the lesson script that was also used while tuning (two readings, vocabulary-hint experiments; `docs/verification/2026-12-04-deepgram-human-voice.md`), not on a held-out set. A `HELD-OUT` HTML comment in both files marks where the held-out WER (x/59) and latency go once `docs/verification/2026-12-04-held-out-eval-protocol.md` has a result. No held-out number is shown.
- The Devpost Accomplishments no longer list an automated-test count. Kept as results: Start → Active 1.22 s with the service awake, finals p50 0.55 s / p95 0.86 s (25 of 37 matched), 599 finals with 0 duplicates in the 20-minute soak, and the Release ZIP hand-off with axe. The Devpost draft is 891 words excluding HTML comments.
- `docs/kiro.md` now starts with outcomes of the specs and steering (the 10 s < 12 s < 18 s timer contract, the two hosted-smoke defects and the 4 → 1 fix). The counts table moved below the cycle story, under "Repository counts".
- Not changed: `docs/judging/video-shot-list.md`, which has another owner; its evidence card still shows the WER without the tuning-set label.
- No code, test, build, deployment, push, Render configuration change, browser run or hosted request.

<!-- 15.0 %, 21/140, 1.22 s, p50 0.55 s, p95 0.86 s, 25 of 37: docs/verification/2026-12-04-hosted-public-demo-browser.md. Two readings, vocabulary hints: docs/verification/2026-12-04-deepgram-human-voice.md. x/59: docs/verification/2026-12-04-held-out-eval-protocol.md. 20 minutes, 599, 0 duplicates: docs/verification/2026-11-24-task14.md. 10/12/18 s: "2026-12-02 — Task 15.a" note above. 4 → 1: docs/verification/2026-12-02-hosted-staging-smoke.md. 891 words: docs/judging/devpost-draft.md with HTML comments removed, counted with wc -w. -->

### 2026-12-04 — Task 15.d judge-ready visual design (Captions panel and demo page)

**Status:** implemented and checked automatically and in a local browser. Task 15 stays in progress. Reader's redesign is Reader Task 10 and was done in a separate stream. Requirements: SF-7, C-1, C-6, C-11 and C-13.

- Reviewed `ea647a8` (tokens, buttons, surfaces), `0df2fde` (side panel) and `204afad` (narrow-panel padding). Before any change, UI tests 21/21 and Captions tests 315/315 passed. In a local browser run, every view had 0 axe violations except one transient `color-contrast` on Start right after Stop: axe read the colour during the 150 ms transition. No token, class or primitive export was renamed or removed.
- Panel changes: **Export transcript to Reader** now follows the Final captions log, so the caption stage and the final captions sit together. At 400 % zoom (about 90 CSS px) the header mark and title are smaller and the uppercase card labels become plain bold text, so "Captions" no longer breaks mid-word. No accessible name, ID, live region or focus rule changed, and no panel text changed.
- Demo page (`apps/demo/src/index.ts`, new `styles.css`): a deep-indigo header band with a pumpkin rule and mark, a hero that names the project and links both scenarios, the video on a dark screen inside a card with its note as `<figcaption id="video-note">`, a "Try it" list and a link card to the article. The section order is now Captions, then Reader. Kept: `video[data-captions-demo-media]`, `#video-title`, `#lesson-title`, the nav labels and the media query parameters. New `#reader-title`. `article.html` is unchanged; its busy layout is intentional and no stylesheet was added.
- Contrast. Shared tokens: the full table is in `packages/ui/src/tokens/contrast.test.ts`. Body text on the page background is 15.14 (light), 17.19 (dark) and 21.00 (high contrast); primary buttons 7.04, 8.04 and 19.55; danger buttons 6.57, 8.09 and 8.65; unavailable button text 6.73, 8.48 and 16.82; the focus ring on surfaces 7.04, 9.90 and 19.55. Demo page: text 16.5 on white and 15.3 on the page background; muted text 7.8 and 7.2; links 6.3, 5.9 and 5.7 on the tint; the header link 10.1 on indigo; focus 5.5 (light) and 10.1 (header); card boundary 3.4. The pumpkin colour is decorative only (2.3 on white).
- Screenshots and axe: `docs/verification/2026-12-04-ui-redesign/` (README, 21 PNGs, `axe-results.json`, `reflow-results.json`). Chrome 159.0.8154.59 on macOS in a temporary profile, with the local fake-provider gateway and demo server. The demo page and 9 panel views had 0 violations, and none of the 8 reflow measurements scrolled horizontally at 200 % or 400 %. `e2e/scripts/ui-screenshots.ts` now also photographs and scans the demo page and waits 500 ms before the scan after Stop.
- Gates: `pnpm typecheck` exit 0; `pnpm test` exit 0 (66 Vitest files and 722 tests, plus 3 e2e unit tests; Captions 315, UI 21, demo 8, of which 1 is new); `pnpm build` exit 0; `git diff --check` on the changed paths exit 0.
- `pnpm test:e2e` (local, about 50 s): run 1 failed in the recovery step. The recovery heading moved 872 px, and at the end focus was on the Caption display text-size select, which no step had touched. The same suite passed with the pre-change panel build and then passed twice with this change. The cause was not found; foreign keyboard input to the visible test window is suspected but not proven.
- Not checked: screen readers, Edge, Windows, the judge build's look (it talks only to the hosted service), the hosted demo page and representative users. The default caption colours stay black on white in every theme (a user preference), so in Kiroween night the caption stage and the log are white panels. The demo video has no `<track>`; axe lists `video-caption` as incomplete.

### 2026-12-04 — UI redesign integration (Reader stream merged into main)

**Status:** integration and local verification only. No checkbox changed; Task 15 stays in progress.

- Merged `reader-ui-skeleton` (`f8caee4` one app registry, `9bfda3a` Reader redesign, `d94cca4` Reader redesign verification record, based on `204afad`) into `main` at `9439554` with `git merge --no-ff`, as merge commit `71731dc`. No conflicts. The merged tree is `e2fd8ee`, the same tree as the dry run.
- The first merge attempt stopped because `.kiro/specs/reader/tasks.md` had an uncommitted change: the spec task tool's Reader Task 10 marker (`[~]` → `[-]`). After `git diff` showed that marker as the only change in the file, it was discarded with `git checkout`, the merge ran, and the `[-]` marker was written back to the working tree. It is still uncommitted. The uncommitted Captions Task 14/15 markers and both `tasks.meta.json` files were left alone and are not in this commit.
- Gates on the merged tree: `pnpm typecheck` exit 0. `pnpm test` exit 0: 68 Vitest files and 729 tests (core 78, browser 45, UI 21, demo 8, speech gateway 116, Captions 315, Reader 146), plus 3 e2e unit tests. `pnpm build` exit 0 (speech gateway, demo, Reader, Captions). `git diff --check HEAD~1 HEAD` exit 0. The lockfile did not change, so `pnpm install` was not run.
- `pnpm test:e2e` with the local gateway, the fake provider and a temporary Chrome profile passed on the first run: 1 test (Captions acceptance scenario, export to Reader and the Reader article flow) in 50.6 s. No rerun was needed. No temporary profile or test process was left behind.
- Release scripts, listed but not run: the root `build:judge`, `build:staging`, `package:judge` and `package:staging` run `build:judge`, `build:staging`, `zip:judge` and `zip:staging` in every `apps/*` package that defines them, then build the demo. `@accessibility/captions` and `@accessibility/reader` define all four. `@accessibility/demo` and `@accessibility/speech-gateway` define none.
- The second worktree `/Users/yurii/Work/hackathon/kas-reader-ui` was removed after the gates passed. Branch `reader-ui-skeleton` is kept.
- Must happen before submission: the judge Release ZIPs on tag `kiroween-2026-judge` were built before the Captions and Reader redesign. They must be rebuilt from `main` and uploaded again.
- Found, not changed here (the file has another owner): in `docs/judging/video-shot-list.md`, line 14 (2:20–2:43) still lists the old third-app steps (app ID, bundle schema, database map, workspace scripts, shared UI). `docs/skeleton.md` now describes registering the app in `packages/core/src/apps/apps.ts` and adding its scripts. Lines 12–13 (the evidence card and the Kiro spec segment) conflict with the new Devpost text. The owner of that file must update it.
- No push, deployment, Render configuration change, hosted request or release build.
