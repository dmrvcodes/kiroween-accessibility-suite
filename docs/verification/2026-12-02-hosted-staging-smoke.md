# Hosted staging smoke, 2026-12-02 (Task 15.a–15.c build)

**Result:** the hosted Captions path passed end to end in a clean Chrome profile. Unlock, Start, captions, Recover, Return and Stop work against the hosted staging gateway, and a Start after 16.6 minutes of gateway inactivity waited for the sleeping service, then captured the tab. The captions are **sample captions** from the deterministic fake provider; no speech recognition ran. Two defects were found (pre-warm repeats on every service-worker restart; an empty status box is drawn). The waking status text was not observed in the browser.

## Scope and environment

- Requirements in scope: C-1, C-3, C-5, C-6, C-9, C-11, C-12.
- Extension: `apps/captions/.output/chrome-mv3-staging`, built with `pnpm --filter @accessibility/captions build:staging` from local commit `56846ca` (Tasks 15.a–15.c; not pushed). Manifest: permissions `activeTab`, `tabCapture`, `offscreen`, `sidePanel`, `storage`, `scripting`; the only host permission is `https://kiroween-accessibility-gateway.onrender.com/*`; extension ID `glhfgejoljbmglaffgpjhgkpgpmenimc`.
- Gateway: the deployed staging service at `https://kiroween-accessibility-gateway.onrender.com` (fake provider). It does not yet contain the local Task 15.a commit. Demo: `https://kiroween-accessibility-demo.onrender.com/`.
- Browser: Google Chrome 159.0.8154.33 on macOS, a new temporary `--user-data-dir` per run, deleted afterwards. The normal browser profile was not used.
- Method: a temporary CDP driver over `--remote-debugging-pipe` with `--enable-unsafe-extension-debugging`. `Extensions.loadUnpacked` loaded the build and `Extensions.triggerAction` on the demo tab opened the side panel (not a physical click). The project owner typed the access code and activated **Unlock captions** by hand. The driver then ticked consent, started the video and activated Start, Recover, Return and Stop with DOM `click()` calls. A panel observer recorded status text, alert text, caption counts, button states and focus; it recorded only whether the access-code field was present and non-empty. Network events of the service worker recorded method, path, status and duration for gateway requests only. No access code, credential, request or response body, or WebSocket frame was read or retained.
- Caveat: an attached debugger keeps the service worker alive, so the main runs did not see worker restarts. A separate run without a worker attachment measured them (see Findings).

## Results

| Step | Observed |
|---|---|
| Panel open | Locked view, focus on the `h1`. Pre-warm `GET /health` sent at panel open. |
| Cold gateway wake (pre-warm) | HTTP 200 after **17.4 s** (20:40:53 → 20:41:11 UTC) and **17.8 s** (20:56:29 → 20:56:46 UTC). |
| Start without access | "Enter your access code and choose Unlock captions before starting." and focus moved to the access-code field. No gateway request. |
| Unlock (gateway awake) | `/health` 200 in 0.17 s / 0.23 s, then `POST /v1/session-credentials` 201 in 0.71 s / 0.81 s; "Caption access is active until …" about 1.1 s after Unlock (two runs). |
| Access-code field | Non-empty while "Checking the access code." was shown; removed when access became ready. |
| Focus after Unlock | The consent checkbox. |
| Start (gateway awake) | `/health` 0.06–0.10 s → offscreen document → WSS `/stream` 101 → "Active" 0.47 s / 0.70 s after Start. First sample caption about 2 s after Active, then one every 2 s. |
| Video time mapping | 9 of 10 captions offered "Go to 0:0X in video"; the first explained that it started before Captions began following the video. |
| Recover missed moment | Focus on the "Missed moment" heading; frozen list; "Newer captions: 0"; "Go to first mapped caption at 0:02 in video". |
| Return to live captions | Focus back on **Recover missed moment**. |
| Stop | Offscreen document destroyed within 20 ms; "Stopped" after 0.1 s. |

### Start after the gateway slept (Task 15.c)

The gateway's last traffic was the WebSocket close at 21:06:56 UTC. Start was activated at 21:23:31 UTC with the stored credential (16.6 min idle):

| Time after Start | Event |
|---|---|
| +0.0 s | `GET /health` (3 s first probe) |
| +3.1 s | first probe aborted; second probe started (8 s) |
| +11.2 s | second probe aborted; 2 s pause |
| +13.2 s | third probe: HTTP 200 in 67 ms |
| +13.3 s | offscreen document created (the tab-capture stream ID was requested only after the wait) |
| +13.5 s | WSS `/stream` 101 |
| ≤ +16.0 s | panel observed "Active" |
| +19.5 s | three sample captions |

Stop then destroyed the offscreen document at once and the panel showed "Stopped" 0.6 s later. Tab capture worked after the 13 s wait.

## Findings

1. **Pre-warm repeats while a panel is open (defect).** With the side panel open and no debugger attached, Chrome terminated the service worker every 30 s and the panel's reconnect restarted it 0.3–0.9 s later: 5 worker instances in 150 s. Each new instance receives `panel.initialize`, and `background.ts` calls `prewarm()` there with an in-memory rate limit that a new instance does not remember. By code reading, an open Captions panel therefore sends `GET /health` about every 30 s, which keeps the free Render service from sleeping and contradicts the README ("at most one such request per minute"). The requests themselves were not captured in this run, because capturing them requires attaching to the worker. Suggested fix: pre-warm only when the panel is opened (not on reconnect), and keep the last pre-warm time in `chrome.storage.session` so StrictMode and reopenings within a minute do not repeat it.
2. **Empty status box (cosmetic).** In the recovery view an empty `role="status"` region is drawn as a box with the accent border under "Go to first mapped caption". `.a11y-status` (`packages/ui/src/primitives/primitives.css`) styles the live region even when empty. Suggested fix: an `.a11y-status:empty` rule that removes padding, margin, border and background while keeping the region in the DOM.

### Fixes on 2026-12-03

- **Finding 1 fixed and measured.** `panel.initialize` now carries `reason: "open" | "reconnect"` and the worker pre-warms only on `open`. Measured with the development build against a local counting server on `127.0.0.1:8787` that answers `/health`, side panel open for 100 s, no worker attachment: before the fix 4 worker instances and **4** `GET /health` requests, 30 s apart (12:42:28, 12:42:58, 12:43:29, 12:43:59 UTC); after the fix 4 worker instances and **1** request, at panel open.
- **Finding 2 fixed, not re-checked in a browser.** `.a11y-status:empty` removes margin, padding, border and background; the region stays in the DOM. A unit test confirms that an empty `StatusMessage` matches `:empty`.

## Not verified

- The "Starting the caption service. This can take up to a minute." status in a real panel. During the cold Start the panel window was in the background and the observer's 150 ms timer was throttled, so no panel state between Start and "Active" was recorded. The wait itself is proven by the network sequence above; the text is covered only by unit and jsdom axe tests.
- The Unlock-side wake: in both Unlock runs the pre-warm had already woken the gateway.
- Task 15.a on the hosted gateway (not deployed), Deepgram, the judge build, Edge, screen readers and zoom.
- Actions the project owner took in the panel after the first Stop (opening a transcript, a bookmark) were not evaluated.

Attempt history: run 1 stopped before the panel opened (driver used a page instead of a tab target; no gateway request). Run 2 ended without a code entered (only the Start-without-access case above). Run 3 reached "Active" with 10 sample captions and was cut off when the operator's session ended, closing that browser. Run 4 produced the results above.
