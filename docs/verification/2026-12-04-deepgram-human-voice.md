# Deepgram on the project owner's narration, 2026-12-04

**Result:** the project owner's 96-second reading of the lesson script, sent through the local gateway with Deepgram, produced 39 final captions with 17 word errors in 140 words (WER 12.1 %). "refraction" was heard as "reflection" all four times, which reverses the lesson's meaning on screen. Finals arrived 1.27 s (p50) after their speech, but in two stretches they fell 4–12.6 s behind and then caught up. Because this run had no browser, the similar mid-lesson delay in the browser run of the same day is not explained by the side panel.

## Setup

- The same gateway build, protocol client and scoring as `docs/verification/2026-12-03-deepgram-local.md`: local gateway (`0a4ce81` build, `SPEECH_PROVIDER=deepgram`, model `nova-3`), real-time 100 ms frames, WER against the script after lower-casing and removing punctuation.
- Audio: `lesson.m4a` recorded by the project owner on a Mac (AAC, 48 kHz mono, 96.0 s), converted to 16 kHz mono PCM16. The recording is not in the repository; its publication rights are not recorded yet.

## Measurements

| Metric | Value |
|---|---|
| Final captions | 39 (shorter phrases than the synthetic run) |
| Word errors | 17 of 140 (WER 12.1 %) |
| Final after the end of its speech | p50 1.27 s, p95 11.8 s, max 12.6 s; 17 of 39 within 1 s |
| First interim after a segment starts | p50 2.33 s |
| Gateway stream summary | 979 frames, 106 transcript messages, 0 dropped provider events, ended with `client_stop` |

Errors: straight → strand, arrives → rise, leaves → lies, bends → pans (2), **refraction → reflection (4)**, straw → stroke, of → or, prism → breeze, bounces → bounce, and four dropped "a".

Delays: finals for 2–20 s and 49–62 s of the audio arrived 4–12.6 s late and then the backlog cleared; the rest arrived within about 1 s. The client sent audio in real time throughout and the gateway dropped no provider events, so the backlog is upstream of the gateway's client side (Deepgram or the network between them). It was not seen in the synthetic run on 2026-12-03.

## What this means

- A recording with clearer articulation of the key terms, or vocabulary prompting for the lesson terms, is needed before the demo shows this lesson; otherwise the captions say "reflection" where the speaker says "refraction".
- Accuracy claims in submission materials must include this human-voice result, not only the synthetic 0.7 %.
