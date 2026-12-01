# Hosted staging smoke, 2026-12-01

**Result:** blocked before credential exchange and WSS. The clean-profile hosted scenario was not completed, so Captions Task 15 remains in progress.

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

Task 15 remains incomplete. A new clean-profile run with a fresh usable grant must verify unlock, explicit Start, WSS, fake provisional-to-final captions, audible-path instrumentation, recovery, Stop cleanup, and 200%/400% reflow after the side-panel initialization defect is resolved.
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