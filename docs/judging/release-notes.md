# Kiroween 2026 judge builds

Two separate Chrome Manifest V3 extensions built on one shared foundation: Captions and Reader.

## Install

1. Download both ZIP assets below and unzip them into separate folders.
2. Open `chrome://extensions` in Chrome 116 or later, enable **Developer mode**, choose **Load unpacked**, then select each folder.
3. Open the [narrated demo lesson](https://kiroween-accessibility-demo.onrender.com/) and play its video. Choose the Captions toolbar button, tick the audio-sharing consent box, then choose **Start captions**. No access code is needed.
4. Choose **Recover missed moment**, select a caption and **Export selected moment to Reader**. Open Reader, import the `.kiro.json` file, choose **Continue from…**, adjust text size and choose **Play**.

The hosted caption service uses Deepgram. Recorded cold wakes took 13–18 seconds; in a separate ZIP smoke, Start → Active took 24.7 seconds with the service's initial state uncontrolled. Captions sends tab audio to the gateway only after consent and Start. Reader's article extraction and saved transcripts stay in the browser.

Verification: the [release ZIP hosted smoke](https://github.com/dmrvcodes/kiroween-accessibility-suite/blob/main/docs/verification/2026-12-04-release-zip-hosted-smoke.md) passed the Captions → Reader handoff. On the same ZIPs, axe found 0 violations across four judge-build states, and 200%/400% reflow showed no horizontal overflow. The [accuracy record](https://github.com/dmrvcodes/kiroween-accessibility-suite/blob/main/docs/verification/2026-12-04-hosted-public-demo-browser.md) reports 15.0% WER on one 140-word recording by one speaker. The browser smoke was scripted; screen-reader and participant sessions are still pending.
