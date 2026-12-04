# Release ZIP → hosted Deepgram → Reader smoke, 2026-12-04

**Result: passed.** A new Chrome profile loaded the two unpacked directories extracted from freshly built judge ZIPs. The scripted flow used the hosted narrated demo and Deepgram gateway: consent, Start, final captions, Recover, export of a selected moment, Reader import, Continue from, Play, Stop, then Captions Stop. No access code was entered. A script drove the browser; this was not a human accessibility session, and actual loudspeaker output was not listened to.

## Build and environment

- Source: `013a76b` plus the pending no-code error-copy and test-runner changes in the working tree. Record the release SHA after commit; do not present this as a test of a different commit.
- Command: `pnpm package:judge`, then `node --experimental-strip-types scripts/hosted-release-smoke.ts` from `e2e/`.
- Captions ZIP SHA-256: `e8068138a55349d41cb5b9cd78ddbaf1188511763009f724053c32d379962c4a`.
- Reader ZIP SHA-256: `60b03cddcb9b008df378b9cc63422a4d603b80a90c8d94dc988521a03dd8d501`.
- Browser: Google Chrome 159.0.8154.59 on macOS in a temporary profile; `Extensions.loadUnpacked` loaded directories extracted from the ZIPs. Captions ID matched the hosted allowlist: `glhfgejoljbmglaffgpjhgkpgpmenimc`.
- Hosted URLs: `https://kiroween-accessibility-demo.onrender.com/` and the gateway in the judge manifest. The service was not deliberately kept warm or put to sleep; this run's Start timing is a separate observation, not steady-state latency.

## Observations

| Check | Observed |
|---|---|
| Access UI | No code field; consent and Start succeeded. |
| Start → Active | 24.706 s in this run. |
| Recognized speech | At least 2 final captions before Recover; this smoke did not calculate WER or finalization latency. |
| Recover and export | Selected a recovery caption; the downloaded validated bundle had 2 finalized blocks and a resume target. No credential marker in the file. |
| Reader | Imported the bundle; Continue from focused the selected block; Play changed the speech-controller state. Audible output was not checked. |
| Stop | Captions showed Stopped and the offscreen document was gone. |

The 24.706 s Start timing includes service readiness and must not be substituted for the prior 1.22 s warm Start from [the hosted public-demo run](2026-12-04-hosted-public-demo-browser.md). This run does not establish a cold-wake distribution. A screenshot/video review and a human screen-reader pass remain outstanding.
