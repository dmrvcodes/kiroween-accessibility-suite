# Release ZIP → hosted Deepgram → Reader smoke, 2026-12-04

**Result: passed.** A new Chrome profile loaded the two unpacked directories extracted from freshly built judge ZIPs. The scripted flow used the hosted narrated demo and Deepgram gateway: consent, Start, final captions, Recover, export of a selected moment, Reader import, Continue from, Play, Stop, then Captions Stop. No access code was entered. A script drove the browser; this was not a human accessibility session, and actual loudspeaker output was not listened to.

## Build and environment

- Source code and judge packages: `db1a1a1`. The same ZIP SHA-256 values were reproduced after that commit. The later release-link documentation change does not alter extension code.
- Command: `pnpm package:judge`, then `pnpm --filter @accessibility/e2e smoke:hosted-release`.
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

## Repeat on the same release assets: accessibility pass

The script was extended to run axe-core and viewport-emulated reflow checks after loading the same two released ZIPs (the SHA-256 values above did not change). The repeat passed the same handoff with a warm Start → Active of **1.333 s**. Axe found **0 violations** across four judge-build states: Captions stopped, active, recovery, and Reader imported. Each state passed 200% and 400% reflow checks with no horizontal overflow (8 checks). This is an automated layout check; it does not establish VoiceOver behavior or audible output.
