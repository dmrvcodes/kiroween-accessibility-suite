# Demo video shot list (target: 2 min 45 s)

**Story:** Mia misses a sentence in a web lesson, recovers it without stopping the lesson, then continues from that exact point in a more readable view. Mia is an illustrative persona, not a participant or testimonial. Put “Illustrative scenario” on screen during the opening. Capture the actual Release ZIPs and the hosted Deepgram demo. Keep the whole submission video below three minutes.

| Time | What the viewer sees | Suggested narration / proof |
|---|---|---|
| 0:00–0:12 | The lesson video continues while captions are unavailable. On-screen label: “Illustrative scenario”. | “Mia misses a sentence during an online lesson. The lesson keeps moving, and she needs to recover that moment without losing the explanation.” This establishes the recurring task immediately without suggesting user research. |
| 0:12–0:37 | Open Captions from the Chrome toolbar. Show the audio consent checkbox, select it, press Start, then show live interim and finalized text while the narrated lesson plays. | “Captions listens only to the tab Mia chose, after she gives consent. The judge build gets temporary demo access automatically.” Show the actual hosted Deepgram stream. No fake-provider output. |
| 0:37–0:57 | Select **Recover missed moment** while live captions continue; show the frozen 45-second window and a growing “newer” count. Select one caption. If its source time is mapped, activate video navigation, then return to live. | “She can review the last 45 seconds while the lesson continues. This selected line is the point she wants to keep.” If no video-time link is available, omit navigation and move on. |
| 0:57–1:22 | Select **Export selected moment to Reader**. Open Reader and import the downloaded `.kiro.json` file. Show **Resume point** and its selected excerpt/time. | “The handoff is a validated file. Reader receives the chosen caption as its resume point.” Make the excerpt/time readable on screen; this proves the transfer. |
| 1:22–1:42 | Select **Continue from…**, show focus land on the matching transcript block, open **Reading preferences**, increase **Text size (%)** and press **Play**. | “Reader resumes at that caption, with larger text and read-aloud controls.” The controller changed state in the hosted smoke, but actual loudspeaker output was not checked there. For this clip, capture audible speech or describe only the visible controller state. |
| 1:42–2:00 | Clean evidence card with four figures. | **Warm Start → Active: 1.22 s.** **Final-caption delay: p50 0.55 s, p95 0.86 s (25 captions matched).** **WER: 15.0% (21 errors / 140 words; one speaker, one recording).** **axe: 0 violations on 10 browser views.** Cite the verification records in the YouTube description. If the held-out eval finishes, replace the WER figure with its score and denominator. Do not combine the two datasets. |
| 2:00–2:20 | Show the actual Kiro spec criterion C-3/C-5, Tasks 15.a–c, a relevant test and the committed implementation note. Keep the cursor on the real files. | “Kiro specs set the service-start timer contract before implementation. Tasks and verification notes kept the change reviewable. Hosted checks then exposed repeated health probes, which we reduced from four to one.” Do not show a staged “Starting…” panel; that exact state has not been observed in a real panel. |
| 2:20–2:43 | Skeleton Crew proof: show Captions and Reader as separate extension folders/builds side by side; draw the shared `core`, `browser`, `ui` packages beneath both. Highlight one concrete shared contract, then the third-app integration points from `docs/skeleton.md`. | “Two independent extensions use the same document, storage and UI foundation. They do not import one another. A third app plugs in through the app ID, bundle schema, database map, workspace scripts and shared UI.” Keep names legible; this is the category thesis, not a decorative architecture card. |
| 2:43–2:55 | End card with project name, category **Skeleton Crew**, public GitHub Release and hosted demo URL. | “Kiroween Accessibility Suite. Skeleton Crew.” Leave the URLs on screen long enough to read. |

## Capture checklist

- Record one continuous product flow from the judge Release ZIPs where possible; avoid jump cuts that imply an unobserved transition.
- Keep browser text and selected resume excerpt large enough to read at phone size. Zoom in during the Reader handoff and architecture segment rather than shrinking the full desktop to fit.
- Use the 1.22 s figure only with the “warm gateway” label. A separate ZIP smoke took 24.7 s with uncontrolled service state; that is not the steady-state measurement.
- If showing the “Starting the caption service” copy, use a code/spec/test shot and label it as the designed fallback. Do not present it as an observed hosted UI state until recorded on a genuinely cold service.
- Record actual Reader speech output if the video claims that Mia hears the text. Otherwise say “read-aloud control” and show only what was verified.
- No screen-reader or representative-user testing has been completed. Do not imply Mia is a real tester.
- Check the footage against the Release assets and their hashes. Use only project-owned/cleared demo audio; no copyrighted music or unlicensed logos. Upload to YouTube as public and verify playback from a signed-out browser before submitting.

## Evidence links for the video description

- [Hosted Deepgram metrics and Recover](../verification/2026-12-04-hosted-public-demo-browser.md)
- [Release ZIP handoff, axe and reflow](../verification/2026-12-04-release-zip-hosted-smoke.md)
- [Parallel gateway admission](../verification/2026-12-04-hosted-parallel-streams.md)
- [Kiro usage and spec-driven example](../kiro.md)
- [Shared foundation and third-app extension points](../skeleton.md)
