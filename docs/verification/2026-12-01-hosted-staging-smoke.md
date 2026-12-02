# Hosted staging smoke, 2026-12-01

**Result:** the compromised staging access code was rotated on 2026-12-01 at 21:32 UTC, but a later direct diagnostic exchange proved that the approved local replacement plaintext does not match the grant hash currently accepted by staging. The one authorized direct request returned HTTP 401 with safe code `invalid_access_code`; Render recorded the same outcome. The gateway route, extension origin allowlist and fake-provider configuration are valid. No WSS connection or capture was attempted. Captions Task 15 remains in progress, and no second rotation or hosted configuration change was made.

## Scope and environment

- Requirements in scope: C-1, C-2, C-3, C-6, C-9, C-10, C-11 and C-12.
- Candidate commit: `e9b39ca01a5623e03a7a93c6639eda5d608bae5d`.
- Browser: Google Chrome 159.0.8154.33 on macOS 27.2.1.
- Extension directory: `/Users/yurii/Work/hackathon/kiroween-accessibility-suite/apps/captions/.output/chrome-mv3-staging`.
- Chrome ran only with the isolated profile `/tmp/kiroween-captions-staging-phase1.OUYPro`. The normal browser profile was not used.
- Load method: Chrome DevTools Protocol `Extensions.loadUnpacked`, equivalent to the approved **Load unpacked** action, with the exact directory above.
- Toolbar invocation used `Extensions.triggerAction`; it was not a physical click.

## Load, manifest and startup

- Chrome loaded the extension as **Captions**, enabled, with ID `glhfgejoljbmglaffgpjhgkpgpmenimc`.
- The loaded manifest reported minimum Chrome 116 and permissions `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage` and `scripting`.
- The only host permission was `https://kiroween-accessibility-gateway.onrender.com/*`; no localhost permission was present.
- `background.js` registered and ran as the service worker. The extension page reported zero manifest errors, runtime errors and warnings. Attached service-worker and side-panel consoles reported zero observed exceptions or error/warning entries during startup inspection.
- The public staging build contained the expected hosted gateway and demo origins. The hosted demo opened at `https://kiroween-accessibility-demo.onrender.com/` with title **Accessibility Suite Demo Lesson**.
- The loaded disclosure identified the project gateway and deterministic sample provider, stated that it does not recognize spoken words, and explained that tab audio is captured only after Start and is kept audible through the capture path. This matches staging fake-provider mode.

## Hosted health

A safe `GET https://kiroween-accessibility-gateway.onrender.com/health` returned:

- HTTP 200
- `status`: `ok`
- `service`: `speech-gateway`
- `protocolVersion`: `1`
- `provider`: `fake`

No response headers were retained.

## Credential and capture blocker

An approved existing local plaintext access-code source was present. The value was not copied into the repository, hashed or retained in evidence. During source discovery, an overly broad variable-name search inadvertently exposed the value once in session tool output. Treat that code as compromised and rotate it before the next hosted run; the value is not repeated here.

The credential flow could not proceed reliably because a freshly opened hosted side panel remained at **Checking caption access** for more than 15 seconds. The access field remained visible and focus was on the `h1`. Closing the earlier panel target and invoking the toolbar action on a new hosted-demo tab reproduced the same state. Chrome's extension page still reported zero manifest/runtime errors and warnings.

Because this is a staging defect in the required flow, testing stopped without changing product source code:

- no successful credential exchange was observed;
- `storage.session` contained no stream credential;
- the access code was absent from `storage.session`, `storage.local` and the extension's IndexedDB records in the non-successful UI attempt;
- Start was not reached, so no capture session or WSS stream was opened;
- no offscreen document existed at stop time;
- provisional/final captions, recovery, source navigation and Stop cleanup could not be tested.

## Keyboard and reflow

- The side panel opened through the CDP toolbar-action equivalent and placed focus on its `h1`, as designed.
- The keyboard-only unlock, consent, Start, recovery and Stop path was blocked by the caption-access initialization state.
- The 200% and 400% reflow checks were not run after the defect was reproduced. No screenshots were retained.

## Cleanup

- Capture never started, and the final target inspection found zero offscreen-document targets.
- The isolated Chrome main process was sent `SIGTERM` only after its command line was verified to contain the approved temporary profile path.
- Process inspection then found zero Chrome processes using that profile.
- `/tmp/kiroween-captions-staging-phase1.OUYPro` was removed and its absence was verified.
- No deployment, hosted configuration, product source, commit or push was performed.

## Release impact

Task 15 remains incomplete. The fourth clean-profile retest below verifies that the side panel now reaches and preserves the normal locked access state. A later run with a rotated fresh grant must still verify unlock, explicit Start, WSS, fake provisional-to-final captions, audible-path instrumentation, recovery, Stop cleanup, and the complete hosted flow.
## Defect fix and retest preparation

**Status: retest pending.** Task 15 remains in progress. This phase made no hosted request, credential exchange, WebSocket connection, capture attempt, deployment or hosted configuration change.

### Root cause

The panel opened a runtime port and waited for the service worker's unsolicited connect-time `access.snapshot`. That one-way startup sequence had no panel acknowledgement, retry or deadline. If the first access snapshot was not delivered or was rejected, the React access value stayed `null`; `accessStatusText` therefore continued to show **Checking caption access** indefinitely even while the worker stayed active. The storage refresh could publish later only when its view changed, so a missing credential and the initial `none` view did not guarantee another snapshot. Storage read failures were also converted to an ordinary missing credential, which hid the initialization failure.

### Fix

- Added the validated `panel.initialize` runtime command. `PanelConnection` installs message and disconnect listeners first, starts a five-second access-startup deadline, and then requests fresh session, archive and access snapshots. The worker no longer relies on unsolicited connect-time snapshots.
- A valid access snapshot cancels the deadline. A missing or rejected reply, a failed port connection or a failed initialization post reaches `{ status: "none", reason: "access_initialization_failed" }`, leaving the access field available with an actionable message instead of an indefinite spinner.
- Credential storage read and save failures now keep their own typed locked state. They are reported locally without including an access code or stream credential. Credential validation, expiry margin and explicit user exchange behavior are unchanged; no code is exchanged automatically.

### Regression and gates

- Focused: `pnpm --filter @accessibility/captions exec vitest run tests/access.test.ts tests/panel-connection.test.ts tests/captions-app.test.tsx` passed, 3 files / 25 tests. The regression test drops the initialization response, verifies no premature unlock, advances the deterministic startup deadline and expects the actionable locked state. A companion test verifies that the listener exists before `panel.initialize` is posted and that a valid stored-access snapshot cancels the deadline.
- Focused Captions typecheck passed.
- Root `pnpm typecheck`: passed, 8 workspace projects.
- Root `pnpm test`: passed, 62 files / 640 tests (Demo 1/4, Core 6/74, Speech Gateway 4/102, Browser 4/42, UI 3/17, Captions 30/255, Reader 14/146).
- Root `pnpm build`: passed, 4 build projects.
- Root `git diff --check`: passed.

### Refreshed staging output

`pnpm build:staging` passed using the existing ignored staging-local environment without printing it. The refreshed `apps/captions/.output/chrome-mv3-staging` public output checks passed:

- manifest-derived extension ID `glhfgejoljbmglaffgpjhgkpgpmenimc`;
- minimum Chrome 116;
- permissions `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`, `scripting`;
- only `https://kiroween-accessibility-gateway.onrender.com/*` as a host permission;
- hosted gateway base, credential and stream route paths, hosted demo origin and deterministic sample-provider disclosure present;
- `panel.initialize` and `access_initialization_failed` present in the refreshed public bundles;
- six server-only secret markers absent from all public staging artifacts.

No package was produced and nothing was deployed or pushed.

### Browser handoff point

Google Chrome 159.0.8154.33 is running with the new isolated profile `/tmp/kiroween-captions-staging-retest.8QuXIu`. The active page is `chrome://extensions/`. The launch command used no extension-loading flag, the fresh profile records zero extension settings, and no extension load mechanism has been invoked. Testing stopped before **Load unpacked** as required.

The old staging access code exposed during the previous broad search remains compromised and must be rotated externally before any credential retest. Its value was not read or reproduced in this phase.

## Second retest blocker and reconnect-deadline fix

**Status: third retest pending.** Task 15 remains in progress. This fix phase made no hosted request, credential exchange, WebSocket connection, capture attempt, deployment or hosted configuration change. The previously exposed access code remains blocked and was not read or used.

### Authoritative second retest

The corrected staging extension was loaded in an isolated profile. The side panel still displayed **Checking caption access** at 5 seconds and at 28,585 ms. The access field and **Unlock captions** button existed, and the service worker had no reported startup error. Testing stopped before any credential exchange, offscreen document, capture session or WSS connection.

### Confirmed root cause

`PanelConnection` treated its five-second startup watchdog as a per-port timer. Its disconnect listener cleared the watchdog and immediately called `open()`, while the next `open()` cleared and restarted the watchdog. A runtime-port disconnect/reconnect loop could therefore keep moving the deadline forward forever. The prior regression dropped one response on a stable port and did not exercise repeated disconnects.

### Fix

- The access initialization deadline now starts on the first `open()` attempt only and remains active across runtime-port disconnects and reconnects.
- A valid `access.snapshot` from any later port cancels the original deadline. `close()` cancels both the deadline and pending reconnect work.
- Deadline expiry changes access to `{ status: "none", reason: "access_initialization_failed" }` once, including while the view is between ports. Later disconnects cannot restart the deadline or emit the failure again.
- Runtime-port reconnection remains view-only and cannot start capture. It now uses one pending 100 ms timer, preventing synchronous recursive reconnect spinning.
- Fixed local diagnostics distinguish **Panel port disconnected before access snapshot** from **Access snapshot missing at initialization deadline**. Connection and initialization exceptions are converted to fixed messages; payload values and arbitrary browser error text are not logged. Sender validation and service-worker security checks are unchanged.

### Regression and gates

- Focused: `pnpm --filter @accessibility/captions exec vitest run tests/panel-connection.test.ts` passed, 1 file / 6 tests. Coverage includes repeated reconnects preserving the first deadline, a valid snapshot on a later port, `close()` cancellation, a throwing port connection, exactly-once failure and no leaked timers or reconnect work.
- Root `pnpm typecheck`: passed, 8 workspace projects.
- Root `pnpm test`: passed, 62 files / 644 tests (Demo 1/4, Core 6/74, Speech Gateway 4/102, Browser 4/42, UI 3/17, Captions 30/259, Reader 14/146).
- Root `pnpm build`: passed, 4 build projects.
- Root `git diff --check`: passed before documentation updates and is rerun before commit.

### Refreshed staging output

`pnpm build:staging` passed using the existing ignored staging-local environment without displaying it. Public artifact checks passed for:

- manifest-derived extension ID `glhfgejoljbmglaffgpjhgkpgpmenimc`;
- minimum Chrome 116;
- permissions `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`, `scripting`;
- only `https://kiroween-accessibility-gateway.onrender.com/*` as a host permission, with no loopback host permission;
- hosted gateway/demo origins, credential and stream routes, `panel.initialize`, `access_initialization_failed` and the fixed safe diagnostic classes;
- six server-only configuration markers absent from public staging artifacts.

No package was produced, and nothing was deployed or pushed. A new isolated Chrome profile must stop at `chrome://extensions/` before any extension load for the third retest.

## Third staging retest: still blocked

**Status:** Task 15 remains in progress. The bounded access-initialization behavior still fails in the built staging extension. This run did not read, enter, submit, hash or compare an access code. It made no hosted request, credential exchange, WSS connection or capture attempt.

### Authoritative environment and method

- Google Chrome 159.0.8154.33 used only `/tmp/kiroween-captions-third-retest.XPaxzC` and loaded only `apps/captions/.output/chrome-mv3-staging`.
- The unpacked extension was loaded with CDP `Extensions.loadUnpacked`; the toolbar was invoked with `Extensions.triggerAction`. Panel close/reopen used `chrome.sidePanel.close()` from the service worker. These are automated equivalents, not physical toolbar or panel actions.
- Testing used two empty loopback HTTP pages from a temporary local server. No hosted demo, health endpoint or gateway request was needed.
- An initial harness observation attached before React rendered and was discarded. Chrome was stopped, the exact approved profile was deleted and recreated, and the authoritative run below started from that empty profile.

### Load and startup

- Chrome reported **Captions**, enabled, with stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc` and minimum Chrome 116.
- Permissions were `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage` and `scripting`. The only host permission was `https://kiroween-accessibility-gateway.onrender.com/*`.
- `background.js` started as the service worker. The extension card reported zero manifest errors, runtime errors and warnings. Attached service-worker and panel sessions observed zero uncaught exceptions.

### Access initialization timing

Elapsed time is the panel document's `performance.now()` value, so it starts at side-panel navigation. The access field and **Unlock captions** button were present in every observation.

| Opening | First observation | State after the 5.5 s bound | Port observations before panel close |
|---|---:|---:|---|
| First safe tab | 106 ms: **Checking caption access** | 5,508 ms: still checking | 1 connection, sender shape accepted; 0 sender-shape rejects; 1 disconnect; 0 reconnects |
| Reopen on first tab | 60 ms: **Checking caption access** | 5,509 ms: still checking | 1 connection, sender shape accepted; 0 sender-shape rejects; 1 disconnect; 0 reconnects |
| Second safe tab | 54 ms: **Checking caption access** | 5,520 ms: still checking | 1 connection, sender shape accepted; 0 sender-shape rejects; 1 disconnect; 0 reconnects |

The result was deterministic and failed the required bound. Fixed diagnostic counts were all zero: pre-snapshot disconnect, deadline after disconnect, missing-snapshot deadline, connection failure, initialization-post failure and rejected panel event. There were also zero other observed console errors.

The count-only port observer rules out the service worker's sender checks for this run: every panel port had the extension ID and extension origin expected by `background.ts`, and no port had a rejected sender shape. The immediate disconnect instead matches React development `StrictMode`: the first effect opens the memoized `PanelConnection`, the effect cleanup calls `close()`, and the second effect calls `open()` on the same permanently closed instance. `close()` clears the access deadline and pending reconnect work, so no access snapshot, reconnect or actionable timeout state can follow. This integration path is not covered by the fake-clock unit tests.

### Safety, keyboard and reflow

- `storage.session`: 0 entries; no stream-credential key; no access-code-named key.
- `storage.local`: 0 entries; no stream-credential key; no access-code-named key. No code was entered, so no code value could be stored.
- Offscreen contexts: 0. Offscreen targets: 0. Capture entries: 0. Active capture entries: 0.
- Hosted requests observed from attached extension contexts: 0. WebSocket creations: 0.
- Keyboard: the `h1` had initial focus. First Tab focused the access field; second Tab focused **Unlock captions**. Nothing was typed or submitted.
- Emulated 200% zoom: `clientWidth=180`, `scrollWidth=180`, no horizontal overflow.
- Emulated 400% zoom: `clientWidth=90`, `scrollWidth=90`, no horizontal overflow.
- No screenshot was retained because the count and layout measurements were sufficient.

### Cleanup and release impact

Chrome closed after the run. Process inspection found zero processes using `/tmp/kiroween-captions-third-retest.XPaxzC`; the profile was removed and its absence verified. The temporary harness was deleted. No hosted resource, deployment, package, product-code change, commit or push was created.

Task 15 remains blocked before credential exchange. The panel lifecycle must preserve or recreate a usable `PanelConnection` across the `StrictMode` effect cleanup/remount sequence, then a new clean-profile retest must reach either the normal locked snapshot or the actionable initialization-failed state within 5.5 seconds. The compromised old code remains blocked and was not accessed.

## StrictMode lifecycle blocker fix: fourth retest pending

**Status:** Task 15 remains in progress. This phase fixed the exact third-retest lifecycle blocker and stopped before loading an extension or contacting any hosted service.

### Root cause and correction

React development `StrictMode` runs the side-panel effect as setup → simulated cleanup → setup while retaining the memoized `PanelConnection`. The first setup opened one port. Cleanup called `close()`, which permanently set the instance closed and cancelled the access deadline. The second setup called `open()` on that same instance, but the closed guard returned immediately. This exactly explains the third retest's one immediate disconnect, zero reconnects, zero deadline diagnostic and indefinite **Checking caption access** state.

`PanelConnection.open()` now treats a deliberate call after `close()` as a fresh view lifecycle. It resets the access-initialization state, creates one new deadline and port, installs listeners and posts `panel.initialize`. `close()` still disconnects the current port and cancels the access deadline and reconnect timer. Both message and disconnect callbacks check current-port identity, so delayed callbacks from the first lifecycle cannot affect the reopened port or its deadline. `send()` rejects while closed and cannot implicitly revive an unmounted view.

### Regression and gates

- Focused lifecycle verification: 2 files, 11 tests passed. Cases cover exact `open(); close(); open();`, a second-lifecycle actionable timeout, stale first-port callbacks, second-port access success, closed-send behavior and all prior reconnect-storm deadline cases.
- A rendered React `<StrictMode>` Root-like hook produced two ports, disconnected the first during simulated cleanup, sent `panel.initialize` on the second and changed access from null to ready. This covers the mounted integration mechanism that the earlier class tests missed.
- Root `pnpm typecheck`: passed across 8 projects.
- Root `pnpm test`: passed, 63 files and 649 tests.
- Root `pnpm build`: passed across 4 projects.
- `git diff --check`: passed before these documentation updates.
- `pnpm build:staging`: passed using the existing ignored staging-local environment without displaying it.
- Public staging checks passed: stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, Chrome 116 minimum, expected permissions, only `https://kiroween-accessibility-gateway.onrender.com/*` as host permission, expected hosted gateway/demo and fake-provider settings, and no occurrence of six server-only configuration markers.

No secret file or access code was read. No Chrome extension was loaded. No hosted request, credential exchange, WSS connection, capture, package, deployment or push occurred. A fourth clean-profile staging retest remains pending, and the compromised old code remains blocked and unused.

## Fourth staging retest: bounded access initialization passed

**Status:** the strict-mode access-initialization fix passed this isolated browser retest. Task 15 remains in progress because the compromised old access code was not read or used, and the full fresh-grant hosted flow still requires a rotated code.

### Authoritative environment and method

- Google Chrome 159.0.8154.33 ran only with `/tmp/kiroween-captions-fourth-retest.RzksI3` and loaded only `apps/captions/.output/chrome-mv3-staging`.
- The unpacked extension was loaded with CDP `Extensions.loadUnpacked`; toolbar invocation used `Extensions.triggerAction`. Panel close used `chrome.sidePanel.close({ windowId })` from the service worker. These are automated equivalents, not physical toolbar or panel actions.
- Testing used two empty loopback HTTP pages from a temporary local server. Browser background networking was disabled. No hosted demo, health endpoint, gateway, credential endpoint or other hosted resource was requested.
- The initial temporary harness observations were discarded because the harness did not attach its early observer to the side-panel target and then omitted Chrome 159's required `windowId` close option. After explicit approval, the authoritative run started from the deleted and freshly recreated approved profile with the corrected harness. Neither discarded attempt produced product evidence or changed source.

### Load and startup

- Chrome reported **Captions**, enabled, with stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, Manifest V3 and minimum Chrome 116.
- Permissions were `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage` and `scripting`. There was one host permission, the configured hosted gateway origin.
- `background.js` ran as one service worker. The extension card reported zero manifest errors, runtime errors and warnings at startup and at the end of the run. Attached extension contexts reported zero uncaught exceptions, other console errors or warnings.

### Access initialization and lifecycle timing

Elapsed times use each side-panel document's `performance.now()`, starting at side-panel navigation. The access snapshot arrived before automation's first DOM observation on every opening, so the transient **Checking caption access** state did not persist long enough to be observed. The normal locked state was already present at the first observation and was confirmed again immediately afterward.

| Opening | First observation | Non-checking confirmation | State after deadline bound | Port lifecycle before close |
|---|---:|---:|---:|---|
| First safe tab | 130 ms: normal locked state | by 154 ms | locked at 5,604 ms | 2 sender-valid connections, 1 StrictMode cleanup disconnect, 0 rejected senders, 0 delayed reconnects |
| Same-tab reopen | 99 ms: normal locked state | by 112 ms | locked at 5,605 ms | 2 sender-valid connections, 1 StrictMode cleanup disconnect, 0 rejected senders, 0 delayed reconnects |
| Second safe tab | 65 ms: normal locked state | by 78 ms | locked at 5,604 ms | 2 sender-valid connections, 1 StrictMode cleanup disconnect, 0 rejected senders, 0 delayed reconnects |

Every opening showed the access-code field and **Unlock captions** button. Initial focus was the `h1` **Captions**. The view remained locked beyond 5.5 seconds, which checks that a late callback or stale first port did not replace the current view. Across all openings there were six sender-valid connections, five expected disconnects before final browser shutdown and zero sender rejects.

Fixed diagnostic counts were all zero: pre-snapshot disconnect, deadline after disconnect, missing-snapshot deadline, connection failure, initialization-post failure and rejected panel event. There were no other extension errors, warnings or uncaught exceptions.

### Storage, resources, keyboard and reflow

Only counts and booleans were inspected; no stored value was read or retained.

- `storage.session`: 0 entries, 0 credential-named keys and 0 access-code-named keys.
- `storage.local`: 0 entries, 0 credential-named keys and 0 access-code-named keys.
- IndexedDB database count: 1. No record values were inspected.
- Offscreen contexts: 0; offscreen targets: 0; capture entries: 0; active capture entries: 0; WebSocket creations: 0; hosted requests: 0.
- Keyboard order was heading → **Access code** field → **Unlock captions**. The field remained empty and no submission occurred.
- Emulated 200% width: `clientWidth=180`, `scrollWidth=180`, 0 overflowing elements.
- Emulated 400% width: `clientWidth=90`, `scrollWidth=90`, 0 overflowing elements.
- No screenshot was retained because timing, focus and layout measurements were sufficient.

### Cleanup and remaining release blocker

Chrome closed after the run. Process inspection found zero Chrome processes using `/tmp/kiroween-captions-fourth-retest.RzksI3`; the profile was removed and its absence verified. The temporary harness was deleted. No product source, package, deployment, hosted configuration or push was created.

The strict-mode access blocker is resolved in staging. Task 15 remains incomplete until a rotated fresh grant can exercise credential exchange, explicit Start, WSS, capture, captions, recovery, media navigation, export and Stop cleanup through the hosted path. The compromised old code remains blocked and unused.

## Staging access-code rotation

**Status:** rotation complete; clean-profile hosted smoke pending. The operation was limited to the staging gateway and the approved ignored local secret source. No production configuration, product source, deployment image or application code changed.

- Target identity was confirmed through the Render API before mutation: public service `kiroween-accessibility-gateway` at `https://kiroween-accessibility-gateway.onrender.com`. The configured provider was `fake`.
- A cryptographically random replacement code and scrypt hash were generated through the gateway's existing `hash-code --generate` command with both outputs captured inside a local process. Neither value was emitted to the terminal, documentation or Git.
- Only `SPEECH_GATEWAY_ACCESS_CODE_HASHES` was updated through Render's [single-variable environment endpoint](https://api-docs.render.com/reference/update-env-var). The provider, fake-provider guard, stable extension allowlist, signing secret, grant expiry, concurrency and audio quotas, origin, branch and deployment code were checked before the update and left unchanged.
- Render applied the configuration change to the existing live deployment. The live commit remained `e9b39ca01a5623e03a7a93c6639eda5d608bae5d`; this was a configuration restart of the same code, not a code deployment.
- The replacement plaintext exists only in `.env.render-staging.local`. The prior plaintext entry was replaced. The file is mode `0600`, ignored by Git, untracked and absent from `git status`.
- Safe post-rotation health check: HTTP 200, `status=ok`, `service=speech-gateway`, `protocolVersion=1`, `provider=fake`. No response headers or other fields were retained.
- The existing staging artifact at `apps/captions/.output/chrome-mv3-staging` postdates the latest runtime source change, so it was not rebuilt. Public checks passed for stable extension ID, Chrome 116 minimum, the single expected hosted gateway permission, hosted gateway/demo configuration, fake-provider presentation and absence of server-only secret markers.
- No request was sent to `/v1/session-credentials`; no WebSocket was opened; no extension was loaded in this phase. The fresh-grant hosted capture, captions, recovery, navigation, export and Stop-cleanup scenario remains pending.

Content describing the Render API operation was rephrased for compliance with licensing restrictions.

## Full hosted smoke attempt after rotation: blocked at exchange

**Status:** load, startup and bounded locked-state verification passed. The keyboard credential step did not reach an unlocked state, and the attached network observer recorded no HTTP outcome for the credential endpoint. The run stopped before Start, WSS, capture or offscreen creation as required. Safe outcome code: `exchange_failed`. The cause was not established in this run, so no product source was changed.

### Approved environment and launch

- Google Chrome 159.0.8154.33 used only `/tmp/kiroween-captions-staging-rotation.iYdQzw` and loaded only `apps/captions/.output/chrome-mv3-staging`.
- The prepared Chrome process was first verified to use that exact profile and to be waiting at `chrome://extensions/`. It lacked the CDP extension-debugging flag, so it was closed. The harness relaunched Chrome on the same approved profile with `--enable-unsafe-extension-debugging` and loaded the approved directory through CDP `Extensions.loadUnpacked`.
- Toolbar invocation used CDP `Extensions.triggerAction`, not a physical toolbar click. Hosted video playback was started by page script. Panel navigation and activation used trusted Playwright keyboard events.
- The rotated plaintext was read only by the running harness from the approved ignored `.env.render-staging.local`, typed into the extension field, redacted from error handling and then discarded. It was not printed, hashed, copied to evidence or written to a new file. No direct credential-endpoint request was made outside the extension.

### Load and startup result

- Chrome loaded **Captions**, enabled, with stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`, Manifest V3 and minimum Chrome 116.
- Permissions were `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage` and `scripting`. The sole host permission was `https://kiroween-accessibility-gateway.onrender.com/*`.
- `background.js` started as the service worker. The extension card showed 0 manifest errors, 0 runtime errors, 0 runtime warnings and no visible errors button. Attached extension diagnostics observed 0 errors, warnings or uncaught exceptions during startup.
- The hosted demo loaded with title **Accessibility Suite Demo Lesson** and exposed the verified demo video element. The panel showed the deterministic sample-provider disclosure and stated that this mode does not recognize spoken words.
- The toolbar-action equivalent opened the panel with focus on the `h1`. The normal locked access view was present at 272 ms, resolved as non-checking by 275 ms and stayed stable for another 6,583 ms through the StrictMode lifecycle.

### Credential blocker and stop boundary

- Keyboard path reached heading → **Access code** → **Unlock captions**. The harness typed the rotated value in-process and activated Unlock with Enter.
- The panel did not reach **Caption access is active** within 15 seconds. The attached service-worker network observer recorded no status for `POST /v1/session-credentials`; no response body was read or retained. Safe result: `exchange_failed`, HTTP status unavailable.
- Because exchange failed, the run did not press consent or Start. It made no capture request and did not attempt WSS, offscreen audio, captions, recovery, source navigation, panel reopen, Stop, saved-transcript operations, export or browser-restart persistence checks.
- Credential presence/expiry, field clearing, post-unlock focus, plaintext absence in extension storage and session-versus-persistent restart behavior remain unverified in this attempt. Deleting the temporary profile removed any browser state from the failed attempt.

### Accessibility evidence available before the blocker

- Real-browser axe on the locked view: 36 passes, 0 violations and 0 incomplete checks.
- CDP viewport emulation, with no screenshots retained:
  - 200%: 180 CSS px, `scrollWidth=180`, `clientWidth=180`, 0 overflowing elements.
  - 400%: 90 CSS px, `scrollWidth=90`, `clientWidth=90`, 0 overflowing elements.
- Active, recovery and stopped axe/reflow checks were not run because the credential stop boundary was reached.

### Cleanup and release impact

- The harness requested browser close, found zero remaining Chrome processes for the approved profile and removed `/tmp/kiroween-captions-staging-rotation.iYdQzw`.
- The temporary harness was deleted. No download, screenshot, transcript, credential, access code, raw audio or browser profile was retained. The approved ignored access-code source remains the only plaintext source.
- No deployment, hosted configuration, package, product-code change or push occurred.
- Task 15 remains in progress. A future authorized run must first establish why the extension produced no observable credential HTTP outcome, then repeat the fresh-grant flow. Fake-provider staging would still not complete the separate judge/Deepgram, Edge and production-package requirements even if the full hosted staging path passed.

## Credential-exchange diagnosis after the blocked full smoke

**Status:** staging grant mismatch confirmed; no configuration change authorized or made. Task 15 remains in progress. Repository state before diagnosis was clean at `92bc519754384929908ed6d16a0eef600f9b6c4f` on `main`, six commits ahead of `origin/main`.

### Direct exchange and Render evidence

A temporary Node script outside the repository loaded the replacement plaintext only in-process from the approved ignored `.env.render-staging.local`. It performed exactly one `POST` to `https://kiroween-accessibility-gateway.onrender.com/v1/session-credentials` with JSON content and `Origin: chrome-extension://glhfgejoljbmglaffgpjhgkpgpmenimc`. The script emitted only allowlisted metadata and was deleted immediately afterward.

- HTTP status: 401.
- Success-response schema valid: false.
- Protocol version: absent.
- Credential present: false.
- Expiry present/future: false/false.
- Safe error code: `invalid_access_code`.

The response body, access code and any credential value were not printed, logged, hashed, stored or returned. No credential was available to retain or use.

A read-only Render API inspection returned HTTP 200 for the expected service, environment and log queries. It confirmed by boolean only:

- expected public service name and URL: true;
- stable extension ID allowlist match: true;
- provider is `fake`: true;
- fake provider is explicitly allowed: true;
- an access-code hash is configured: true;
- grant expiry is present and in the future: true.

The configured staging variable names were `NODE_ENV`, `SPEECH_GATEWAY_ACCESS_CODE_HASHES`, `SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS`, `SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER`, `SPEECH_GATEWAY_CREDENTIAL_SECRET`, `SPEECH_GATEWAY_GRANT_AUDIO_SECONDS`, `SPEECH_GATEWAY_GRANT_EXPIRES_AT`, `SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS`, `SPEECH_GATEWAY_HOST`, `SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS` and `SPEECH_PROVIDER`. No configuration value was retained in evidence.

Render recorded `invalid_access_code` at `2026-12-02T08:51:41.060539501Z`. The safe query window was `2026-12-02T08:22:30.961Z` through `2026-12-02T08:52:30.961Z`. No request body, grant identifier, hash, code or credential was inspected or retained.

### Conclusion and stop boundary

The HTTPS route is reachable, the supplied extension origin is accepted, and the running gateway reaches grant verification. The approved local plaintext has the expected generated-code shape and a 17–32 character length range, but the configured hosted hash rejects it. The immediate blocker is therefore a mismatch between the approved local replacement plaintext and the hash accepted by staging. This evidence does not establish which side of the pair became stale, and the plaintext was deliberately not hashed for comparison.

Because the direct exchange did not succeed, this phase cannot clear or blame the earlier panel submit/message path. The earlier service-worker observer still failed to see an HTTP outcome, but the gateway configuration now independently blocks any successful unlock. No product code, hosted configuration or grant was changed, and no second rotation was attempted. Correcting or rotating the pair requires separate explicit authorization.

### Next-run instrumentation plan

After an authorized correction provides a verified pair, a temporary harness should use the existing keyboard path from `e2e/tests/acceptance.spec.ts` and retain only these observations:

1. Before submission, record only whether the field is nonempty and its coarse length range, never its value or exact length.
2. Add a temporary DOM `submit` listener before typing and record only whether the access form submit event occurred. Keep Playwright's `keyboard.type(...)` and Enter activation; never include the code in traces, screenshots, thrown errors or attachments.
3. Attach a flattened CDP session to the actual extension service-worker target before submission, enable that session's `Network` domain, and record only credential-route fetch start plus HTTP status. Do not read request post data, response bodies or headers.
4. Observe the panel runtime port without product changes and retain message types only. Expected command sequence includes `access.submit`; expected event sequence includes `access.snapshot` statuses `none → exchanging → ready` on success or `none → exchanging → none` with a safe reason on failure.
5. Correlate submit event, `access.submit`, fetch start/status and access snapshots on one monotonic timeline. Stop before consent/Start if any stage is absent or ends in error.

This diagnosis opened no WebSocket, created no offscreen document and made no capture request. Both temporary diagnostic scripts were deleted. Content based on Render API documentation was rephrased for compliance with licensing restrictions.

### Browser handoff

Google Chrome 159.0.8154.33 is waiting at `chrome://extensions/` with the new isolated profile `/tmp/kiroween-captions-credential-retest.gE1WIx`. The launch command contains no extension-loading or extension-debugging flag. Profile inspection found zero unpacked extensions. No load mechanism has been invoked. Stop before **Load unpacked** is preserved; the profile must not be used for a credential retest until the grant-pair mismatch is corrected with separate authorization.

## Staging grant application through deploy-only

**Status:** the saved staging grant was applied and validated on 2026-12-02. Task 15 remains in progress pending the clean-profile extension UI smoke. This phase made no production, provider, product-code or other environment change and did not open WSS or start capture.

### Preflight and authorized deployment

Read-only preflight checks passed before mutation:

- the public target name and HTTPS origin matched the documented staging gateway;
- the provider remained `fake`, with production fake-provider use explicitly enabled for staging;
- the allowlist exactly matched the stable Captions extension ID;
- one saved grant hash was configured, the approved ignored plaintext matched that saved hash, and the grant expiry was in the future;
- the branch, current live deployment and last successful build all matched the expected live commit;
- no deployment was already active.

Exactly one Render deploy request was sent with `deployMode: deploy_only`. It was accepted and deployed the last successful build without a rebuild or cache clear. Safe deployment evidence:

- action type: `deploy_only`;
- accepted: true;
- same commit: true;
- state: `live`;
- created: `2026-12-02T11:58:08.408351Z`;
- started: `2026-12-02T11:58:11.532476Z`;
- finished: `2026-12-02T11:58:32.2631Z`.

The request followed Render's documented [deploy-only mode](https://api-docs.render.com/reference/create-deploy), which applies the last successful build without rebuilding. Content from the API documentation was rephrased for compliance with licensing restrictions.

### Health, direct grant exchange and configuration

A post-deployment health check at `2026-12-02T12:02:21.055Z` returned only the allowlisted evidence fields: HTTP 200, `status=ok`, service `speech-gateway`, protocol version 1 and provider `fake`.

Exactly one direct `POST /v1/session-credentials` used the stable extension Origin and the approved rotated plaintext in-process. Safe result:

- HTTP 201;
- success-response schema valid: true;
- credential present: true;
- expiry in the future: true;
- credential discarded immediately: true.

No response body, credential, code, hash, grant identifier or internal service/deploy identifier was retained. No WebSocket was opened and no capture was attempted. The application log recorded exactly one safe credential outcome, `issued`, at `2026-12-02T11:58:36.626258792Z`, with zero rejected exchanges in the deployment window.

Read-only postchecks confirmed that the current live commit was unchanged, the provider remained `fake`, the stable extension allowlist still matched, one grant was configured, and startup reported the grants authorizer with one grant. The repository and hosted environment configuration were otherwise unchanged.

### Remaining boundary

The direct grant path is now ready for the UI smoke, but this phase deliberately stopped before loading Captions. Google Chrome 159.0.8154.33 is waiting at `chrome://extensions/` with the new isolated profile `/tmp/kiroween-captions-grant-ui.tCOBQv`. Its launch has no extension-load or extension-debugging flag; profile inspection found zero unpacked extension settings and no extensions directory. No extension load mechanism was invoked. Stop before **Load unpacked** is preserved. Task 15 remains in progress until the full clean-profile extension flow is verified.
