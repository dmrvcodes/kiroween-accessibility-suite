# Demo video shot list (target: 2 min 40 s)

Use actual screen capture and the final Release ZIPs. Mia is an **illustrative persona**, not a participant or testimonial. Show the words "illustrative scenario" on screen. Do not show a fake-provider run as live speech.

| Time | Screen and narration | Evidence / guardrail |
|---|---|---|
| 0:00–0:17 | Hosted lesson, a missed sentence. "Mia has mild hearing loss and low vision. She misses a sentence during a web lesson and needs to find it without losing the live explanation." | Persona is illustrative; no participant claim. |
| 0:17–0:48 | Open Captions on the lesson tab, tick audio consent, Start; show real interim and final captions. "No access code. The extension requests demo access after I choose Start." | Show the actual hosted Deepgram run; keep Start and first final in one take. |
| 0:48–1:13 | Recover missed moment, select a caption, navigate the demo video if the caption has a time link; return to live. | If no time link appears, say why and skip the navigation claim. |
| 1:13–1:44 | Export selected moment, import in Reader, Continue from the selected block; enlarge text and activate Play. | Show the imported transcript and focus at the selected block. Do not claim audible speech unless the recording captures it. |
| 1:44–2:00 | Four measured numbers on screen: warm Start → Active 1.22 s; final p50 0.55 s (25 matched); WER 15.0 % on 140 spoken words; axe 0 violations across 10 browser views. | Link the verification records in the video description. Label the sample sizes. |
| 2:00–2:26 | In Kiro: C-3/C-5 requirement → Tasks 15.a–c → test note → panel "Starting the caption service" implementation. "Kiro's specs and steering made the timer contract reviewable before the hosted fix." | Only show actual files and Kiro UI. The waiting text itself has not been observed in a real panel; show code/test, not a staged browser assertion. |
| 2:26–2:40 | Skeleton diagram: `core`, `browser`, `ui` feeding Captions and Reader, then the explicit third-app integration points. End with GitHub Release and demo URL. | `docs/skeleton.md` is the source. |

Before publishing, check every clip against the final ZIP hashes and commit. If the held-out voice result is available, replace one metric with it and show its denominator; otherwise state that the accuracy sample is one speaker in one room.
