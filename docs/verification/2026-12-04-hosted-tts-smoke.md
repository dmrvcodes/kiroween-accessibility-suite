# Hosted Reader cloud voice smoke — 2026-12-04

**Result: passed.** The current judge ZIPs were loaded from a fresh temporary Chrome profile against the hosted demo and speech gateway. The scenario selected the English Helena Deepgram voice explicitly, received MP3 audio from `/v1/tts`, and observed the browser audio `play()` promise resolve. No provider key or credential was written to the extension or the exported transcript.

## Release inputs

- Source and gateway deploy: `6518196` (`6518196352d51c48d62d9fa90fe2d997381c50ab`), Render service `kiroween-accessibility-gateway` reported `live`.
- Judge ZIPs were built from the clean `main` worktree with `pnpm package:judge` and the hosted gateway URL.
- Captions ZIP SHA-256: `823c1c89114fb7f54e6b6bcba6169cb5ac8238d76ddf3f04a0102a6e777081c2`.
- Reader ZIP SHA-256: `108c8a8a917efc934fc04526ed36b41812586015cf53dac53e08f3bae9d4a28a`.
- Browser: Chrome `159.0.8154.59`; Captions extension ID matched the gateway allowlist.
- Hosted services: `https://kiroween-accessibility-demo.onrender.com/` and `https://kiroween-accessibility-gateway.onrender.com/`.

## Observed results

| Check | Result |
|---|---|
| Judge access | No access-code field; audio consent and Start succeeded. |
| Captions | Start → Active in 1.366 s; 2 final captions were available before recovery. |
| Missed moment | Recovery, selected moment export, Reader import, and Continue from selected caption passed. |
| Local Reader voice | Play changed the speech state; Stop returned it to idle. |
| Cloud Reader voice | Selected Helena (`aura-2-helena-en`); hosted `/v1/tts` returned HTTP `200`, `audio/mpeg`; browser audio playback started. |
| Stop | Captions Stop reported stopped and closed the offscreen capture document. |
| Accessibility automation | axe: 0 violations across 4 states; 200% and 400% reflow passed in each state (8 checks). |

The flow used Chrome automation; it did not include a human listening check through physical speakers or a screen-reader user evaluation. This run was warm and does not characterize cold-start latency or speech-recognition WER. The smoke consumes one short live recognition session and one short TTS request.
