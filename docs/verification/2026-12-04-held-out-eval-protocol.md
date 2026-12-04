# Held-out human-voice eval protocol, 2026-12-04

The passage below was chosen after the existing lesson script, vocabulary hints and 140-word accuracy measurement were frozen. It has not been used to tune the ASR setup. The project owner will read it once in a normal room. Do not choose a clearer second take after seeing the first result, edit the transcript, change Deepgram parameters or add vocabulary hints before reporting the result.

## Reference (59 words)

> During the morning lesson, Maya placed a small paper boat in a bowl of water. She added three coins, one at a time, and watched the boat sink after the third coin. Then she folded a wider boat from the same sheet. It carried five coins before water reached the edge. The shape changed how the weight was spread.

Recording target: a single unedited human-voice take in M4A or WAV, with the same microphone and room as the prior narration if possible. Store the recording outside Git. Record device, duration, sample rate, browser, extension and gateway revision. Do not publish personal audio without the speaker's consent.

Place the file at `tmp/heldout-voice.m4a` (ignored by Git), or pass its absolute path to `pnpm --filter @accessibility/e2e eval:heldout-browser /absolute/path/to/recording.m4a`. The script checks the published ZIP hashes, plays the recording in a local Chrome tab, uses the released Captions extension against the hosted gateway and prints only aggregate accuracy counts. Run it once after the recording is final; do not tune or select another take from its output.

Score the first pass as `(substitutions + deletions + insertions) / 59` after lowercase, punctuation removal and standard whitespace normalization. Preserve numbers as spoken words ("three", "five"). Align the recognized final captions to the reference once. Record the raw counts and the full transcript privately; publish only the aggregate and a short error summary. For latency, measure final-caption arrival minus end of the corresponding spoken phrase, report p50/p95 and the number of matched phrases. If the recording is sent directly rather than through tab capture, label that path separately and do not compare its latency to the browser path as if identical.

**Status:** awaiting the owner's recording. No held-out WER or latency result exists yet.
