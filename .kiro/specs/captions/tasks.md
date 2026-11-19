# Captions Tasks

- [x] 1. Prove the highest-risk vertical slice
  - Scaffold WXT service worker, offscreen document and side panel entrypoints.
  - From a toolbar user gesture, capture selected-tab audio and preserve audible playback.
  - Stream a short session to a local fake gateway and display fake provisional/final events.
  - Verify Stop closes all media tracks and the socket.
  - Record browser versions, permissions and spike limitations in the implementation notes.
  - _Requirements: C-1, C-2, C-4, C-6_

- [ ] 2. Define and validate protocols
  - Add versioned runtime and gateway message schemas.
  - Include session IDs, segment IDs, revisions, sequence numbers and typed terminal reasons.
  - Reject malformed and stale-session messages.
  - _Requirements: C-2, C-3, C-4, C-12_

- [ ] 3. Implement capture session state machine
  - Make the service worker the Start/Stop coordinator.
  - Implement requesting, connecting, streaming, reconnecting, stopping, stopped and failed states.
  - Make Stop idempotent and protect all handlers from stale sessions.
  - Add fake-clock transition and cleanup tests.
  - _Requirements: C-1, C-2, C-5_

- [ ] 4. Implement bounded audio processing
  - Add an AudioWorklet that emits negotiated PCM16 mono frames with sequence and capture timing.
  - Preserve captured audio playback through the AudioContext destination.
  - Add a bounded in-memory queue and gap creation on overflow.
  - Never persist raw audio.
  - _Requirements: C-2, C-5, C-7, C-12_

- [ ] 5. Implement the speech gateway with a fake provider
  - Add health and WebSocket streaming endpoints.
  - Implement protocol negotiation, frame validation, session duration and cleanup.
  - Define the provider adapter and deterministic fake provider for integration tests.
  - Reject invalid origins, unsupported encodings and oversized frames.
  - _Requirements: C-3, C-5, C-12_

- [ ] 6. Implement access grants and quotas
  - Exchange a configured demo access code for a short-lived stream credential.
  - Store access codes only as hashes on the gateway.
  - Enforce credential expiry, concurrent streams and audio-duration quota atomically.
  - Release capacity after close, disconnect and timeout.
  - _Requirements: C-3, C-12_

- [ ] 7. Integrate the speech provider
  - Implement the first provider adapter behind `SpeechProviderSession`.
  - Negotiate actual sample rate and supported encoding.
  - Normalize provisional, final, error and close events into the gateway protocol.
  - Keep provider credentials and provider-specific payloads server-side.
  - _Requirements: C-3, C-4, C-5, C-12_

- [ ] 8. Implement deterministic transcript reduction
  - Replace provisional text only with newer revisions.
  - Finalize each segment once and ignore duplicate or older events.
  - Convert finalized segments and explicit gaps into shared document blocks.
  - Add property-based tests across reordered, duplicated and delayed events.
  - _Requirements: C-4, C-5, C-7_

- [ ] 9. Build the accessible side panel
  - Implement disclosure, Start/Stop, textual session state and current captions.
  - Distinguish provisional and final text with semantic text and visual styling.
  - Add caption size, foreground, background and reduced-motion preferences.
  - Keep focus stable and avoid announcing every interim revision.
  - Add Recover missed moment, a 45-second finalized recovery window, newer-result count and an explicit Return to live captions action.
  - _Requirements: C-1, C-6, C-11, C-13_

- [ ] 10. Implement reconnect and gap behavior
  - Add bounded backoff, jitter, deadline and cancellation.
  - Replay buffered audio only within the supported window.
  - Insert visible gaps for irrecoverably lost ranges.
  - Preserve finalized transcript and require manual restart after exhaustion.
  - _Requirements: C-5, C-6, C-7_

- [ ] 11. Implement local transcript, search and bookmarks
  - Persist finalized caption blocks and gaps in the Captions-specific database.
  - Restore active/completed transcript views after panel or browser restart where possible.
  - Add shared search and finalized-segment bookmarks.
  - Make the recovery-window query deterministic at its activation boundary and include explicit gaps.
  - _Requirements: C-7, C-8, C-11, C-13_

- [ ] 12. Implement controlled media time mapping
  - Add a demo HTML5 video with documented content rights.
  - Observe play, pause, seek and rate changes without altering playback.
  - Create mapping epochs and map eligible final segments to media time.
  - Implement keyboard-operable source navigation and disabled explanations.
  - Add property tests for pause, seek and rate-change sequences.
  - Expose recovery-window source navigation only for an eligible first mapped segment.
  - _Requirements: C-9, C-11, C-13_

- [ ] 13. Implement export to Reader
  - Export finalized captions, gaps, eligible bookmarks and source data through the shared transfer format.
  - Include the selected finalized recovery segment as the optional portable resume target.
  - Exclude provisional text, credentials and raw audio.
  - Verify the bundle imports successfully in Reader.
  - _Requirements: C-10, C-12, C-13, SF-10_

- [ ] 14. Verify measured targets and accessibility
  - Run the 20-minute soak test and collect duplicate, cleanup, latency and memory results.
  - Automate the controlled acceptance scenario in Playwright.
  - Run axe-core and complete keyboard, VoiceOver and NVDA checklists.
  - Document test setup and any missed target honestly.
  - _Requirements: C-1, C-2, C-3, C-4, C-5, C-6, C-7, C-8, C-9, C-10, C-11, C-12, C-13_

- [ ] 15. Package Captions and gateway for judging
  - Produce an installable Chrome/Edge build and deploy the gateway with constrained demo grants.
  - Document installation, disclosure, permissions, provider processing and known limitations.
  - Verify the full scenario from a clean browser profile and a fresh grant.
  - _Requirements: C-1, C-2, C-3, C-6, C-9, C-10, C-11, C-12_

## Implementation notes

Add dated notes here when browser spikes, provider behavior or user testing changes the design.

### 2026-11-19 — Task 1 vertical slice

**Status:** implementation and automated checks complete. **Manual browser verification: not verified** (see below).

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
- Schemas live in `src/protocol/schemas.ts` without protocol versioning or sequence numbers. Task 2 completes these.
- There is no separate `failed` phase. A failure is carried as `stopping`/`stopped` with an `error` reason. Task 3 decides whether to add one.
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

Follow the checklist in `apps/captions/README.md`. Still open:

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
