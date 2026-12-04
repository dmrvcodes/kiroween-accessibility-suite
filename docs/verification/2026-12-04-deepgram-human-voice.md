# Deepgram on the project owner's narration, 2026-12-04

**Result:** two readings of the lesson script by the project owner were sent through the local gateway with Deepgram. The second, clearer reading (90 s) scored 13 word errors in 140 words (WER 9.3 %), with finals arriving 0.11 s (p50) after their speech. "Refraction" was still heard as "reflection" four times out of four, so the captions would state the opposite of the lesson. Deepgram vocabulary hints (`keyterm`) did not fix it.

## Setup

- The same gateway build, protocol client and scoring as `docs/verification/2026-12-03-deepgram-local.md`: local gateway (`SPEECH_PROVIDER=deepgram`, model `nova-3`), real-time 100 ms frames, WER against the script after lower-casing and removing punctuation.
- Audio: two `lesson.m4a` recordings by the project owner on a Mac (mono AAC, converted to 16 kHz PCM16). Reading 1: 96.0 s. Reading 2: 89.9 s, clearer. The recordings are not in the repository; their publication rights are not recorded yet.

## Measurements

| Metric | Reading 1 | Reading 2 |
|---|---|---|
| Final captions | 39 | 35 |
| Word errors (WER) | 17 / 140 (12.1 %) | 13 / 140 (9.3 %) |
| Final after the end of its speech, p50 / p95 / max | 1.27 s / 11.8 s / 12.6 s | 0.11 s / 0.21 s / 0.61 s (all 35 within 1 s) |
| First interim after a segment starts, p50 | 2.33 s | 1.11 s |
| "refraction" heard as "reflection" | 4 of 4 | 4 of 4 |

Reading 2 errors: leaves → lives, still → steel, bends → baths and bands, bounces → bounce, four dropped "a", and the four refraction/reflection swaps.

The two backlogs of 4–12.6 s in reading 1 did not occur in reading 2, with the same gateway and client, so they came from outside the gateway (Deepgram or the network) at that time. They match the delays seen in the browser run on the same night; the cause remains unknown.

## Vocabulary hints

A temporary gateway change appended Deepgram `keyterm` parameters (the nova-3 term-boosting feature) and was tested on reading 2:

- `refraction, reflection, prism, lenses, bends, bounces`: WER unchanged at 9.3 %; the first "reflection" became "refraction" and the four refraction/reflection errors remained.
- `refraction` only: WER 10.0 %; one "refraction" correct, one "reflection" turned into "refraction", the rest unchanged.

The change was reverted and is not in the repository. The two words sound close enough in this recording that hints trade one error for another.

## What this means

- The demo narration should not contain both "reflection" and "refraction", or those words need to be read very clearly (re-FRAK-shun with a hard k); otherwise the captions will contradict the lesson. Rewording the lesson to avoid the pair is the reliable fix.
- Accuracy claims in submission materials must use the human-voice result (9.3 % on one speaker, one room), not only the synthetic 0.7 %.
