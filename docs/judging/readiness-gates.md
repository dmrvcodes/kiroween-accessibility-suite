# Judging readiness, 2026-12-04

This records what can be claimed and what is still needed for the Kiroween 2026 Skeleton Crew submission. The two criteria from the borrowed checklist about sponsor devices and agent memory do not apply literally here: this entry uses two separate extensions on one shared software foundation, and Kiro is documented as the development workflow.

| Check | Confirmed evidence | Still required or limited |
| --- | --- | --- |
| Person and recurring pain | The demo uses Mia as an **illustrative** learner who misses a sentence in a lesson; Recover missed moment, transcript, and Reader solve the same scenario. `README.md` and `docs/judging/devpost-draft.md` state that she is not a research participant. | Do not claim product validation with learners. Recruit and run sessions with a learner with hearing loss and one with low vision after submission. |
| Skeleton Crew and one end-to-end scenario | Captions and Reader install independently, share `core`, `browser`, `ui`, and do not import each other. The judge ZIPs completed the hosted Deepgram → Recover → export → copy/paste → Reader resume flow. See `docs/skeleton.md` and `docs/verification/2026-12-04-ux-handoff.md`. | A third app is described as an extension point, not implemented. Keep the submitted video and Devpost story on the two working apps. |
| Measured quality | Warm Start → Active: 1.22 s; matched final-caption latency p50 0.55 s, p95 0.86 s; tuned lesson-script WER 21/140 = 15.0%. Judge ZIP smoke: four views, zero axe violations, 200%/400% viewport-emulated reflow passed. Sources: `docs/verification/2026-12-04-hosted-public-demo-browser.md` and `docs/verification/2026-12-04-ux-handoff.md`. | Held-out WER and latency await the owner's first unedited voice recording (`docs/verification/2026-12-04-held-out-eval-protocol.md`). Do not label 15.0% independent. Screen readers, real zoom, audible output and other speakers are unverified. |
| Kiro as build method | Three Kiro specs, steering, linked tasks and verification notes; the timer order and wake-loop fix show a requirement-to-test-to-hosted-result chain (`docs/kiro.md`). | Kiro is not a product runtime dependency. Do not claim hooks, MCP or agent memory. Show the actual spec, task, test and result in the owner-reviewed video. |
| Accessible modern UI | Captions and Reader use shared contrast-tested tokens, visible controls and focus styles. The compact live-caption stage stayed within 1 CSS px across 18 samples in a local browser; judge ZIPs passed the hosted automated checks (`docs/verification/2026-12-04-ux-handoff.md`). | Complete a human keyboard and screen-reader pass; automated axe/reflow alone does not prove accessibility. Reader's clipboard-read install permission and operating system clipboard persistence must be disclosed. |

## Submission gates

1. **Done:** tested ZIPs and matching public source revision are published in [judge build v2](https://github.com/dmrvcodes/kiroween-accessibility-suite/releases/tag/kiroween-2026-judge-v2); GitHub asset hashes match `docs/verification/2026-12-04-ux-handoff.md`.
2. Enter accurate Devpost story, category, repository, tested release and hosted demo links. Keep the held-out result absent until the recording has been scored.
3. The project owner reviews, records and publishes the required public YouTube video under three minutes. The video was not edited during this work.
4. Complete the Devpost submission before the deadline. A saved draft is not a submitted entry.

After submission, held-out eval and representative-user testing remain important product gates, but their missing results must be stated honestly if they cannot be run before the deadline.
