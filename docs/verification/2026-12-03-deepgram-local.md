# Deepgram live recognition through the local gateway, 2026-12-03

**Result:** real speech was recognized through the project gateway with the Deepgram provider. A 54-second synthetic narration of the demo lesson script produced 19 final captions with one word error in 140 words (WER 0.7 %). Finals arrived 0.22 s (p50) and 0.31 s (p95) after the end of each phrase. This was a protocol-level run without the browser extension; the browser path with Deepgram is not verified yet.

## Setup

- Gateway: `apps/speech-gateway/dist/index.js` built from `0a4ce81`, run on `127.0.0.1:8787` with `SPEECH_PROVIDER=deepgram` (model `nova-3`, the default), grants mode with a locally generated one-time access code, development origin rules. The Deepgram key was read from the git-ignored `apps/speech-gateway/.env.deepgram.local` and never printed.
- Audio: the lesson script (11 sentences, 140 words; the text proposed for the demo narration) spoken by macOS `say` (voice Samantha, rate 165) with 0.9 s pauses between sentences, converted to 16 kHz mono PCM16 (53.8 s), followed by 2 s of silence.
- Client: a temporary Node script speaking protocol v1 like the extension: `POST /v1/session-credentials` with the stable extension origin, then WebSocket `/stream`, `stream.configure` with the credential, and 100 ms `audio.frame` header + binary pairs paced in real time.

## Measurements

| Metric | Value |
|---|---|
| `stream.configure` → `stream.ready` (Deepgram connection opened) | 0.68 s |
| Final captions | 19 |
| Final after the end of its audio (p50 / p95 / max) | 0.22 s / 0.31 s / 0.31 s |
| First interim after the start of its segment (p50 / p95) | 1.17 s / 2.44 s |
| Word error rate against the script (lower case, punctuation removed, "colour" = "color") | 0.7 % (1 substitution: "Lenses **in** glasses" → "Lenses **and** glasses") |
| Gateway stream summary | 557 frames, 55 transcript messages, 0 dropped provider events |

Example finals: "Welcome to today's lesson on how light behaves." · "Refraction is why a straw in a glass of water looks broken at the surface." · "Because each color bends by a slightly different amount."

## Caveats

- Synthetic, clean speech. A human recording in a normal room will likely score lower; repeat with the project owner's narration before quoting accuracy in submission materials.
- The run ended with `malformed_message` because the test client's own `stream.end` lacked the required `reason`; all audio had been sent and recognized by then. This is a harness defect, not a gateway defect.
- Not covered: tab capture, the offscreen AudioWorklet and resampling, the hosted gateway with Deepgram, reconnects, concurrency above one stream.
- Cost: about one minute of streaming from the Deepgram starter credit.
