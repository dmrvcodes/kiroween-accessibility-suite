# Compact Captions stage and Reader handoff, 2026-12-04

## Result

The judge ZIPs built from source revision `5943d5f` passed a scripted Chrome 159 run against the hosted narrated demo and Deepgram gateway. Captions showed final captions, recovered a selected moment, exported its validated bundle, copied it, and Reader pasted it and resumed at the selected block. Reader Play changed the speech controller state; Captions Stop closed the offscreen document. This was an automated browser run, not a human accessibility session. Audible output was not listened to.

- Build: `pnpm package:judge` passed. Captions ZIP SHA-256: `f904b2a25df0da2e33b35e1a368d88c880e6e9d2bdc1130507c42b5c9d3f2e91`. Reader ZIP SHA-256: `19ca528e547ec4f4e671202f0a1aaa19db939f001f0def11da1f104edc183658`.
- Published release: `https://github.com/dmrvcodes/kiroween-accessibility-suite/releases/tag/kiroween-2026-judge-v2`. GitHub reported the same SHA-256 values for both uploaded assets; the tag points to `5943d5f`.
- Local checks: `pnpm typecheck` passed; Captions 316 tests, Reader 148 tests; the local browser acceptance and new handoff tests passed. The current-caption region varied by at most 1 CSS px across 18 samples in the local test. The local test used the fake provider.
- Hosted command: `pnpm --filter @accessibility/e2e smoke:hosted-release` passed with the ZIP contents in a fresh Chrome profile. Start to Active took 17.525 s in this run, with uncontrolled server state. It is not a warm-start estimate. The run observed two final captions before Recover and exported two finalized blocks.
- Hosted accessibility automation: zero axe violations in four views (Captions stopped, active and recovery; Reader imported); no horizontal overflow at viewport-emulated 200% or 400% in those views. Actual browser zoom and screen readers remain unverified.
- Reader's `clipboardRead` permission permits the explicit Paste action and adds an install permission warning. Clipboard text is passed through the same 5 MB limit and transfer-bundle validator as file import. The validated file download remains available. A copied transcript stays in the operating system clipboard until it is replaced; users should avoid copying on a shared device if that matters to them.

## Evidence still needed

- A single untouched recording of the held-out passage for an independent WER and final-caption latency estimate. The file `tmp/heldout-voice.m4a` was absent at this check; no result is claimed.
- A real VoiceOver or NVDA session, a real Chrome zoom check, listening to tab playback and Reader speech, and sessions with a learner with hearing loss and one with low vision. No representative-user result is claimed.
- A public YouTube demo video and completed Devpost submission. The video is owned by the project owner and was not changed here.

Run source: `e2e/scripts/hosted-release-smoke.ts`; local browser source: `e2e/tests/ux-handoff.spec.ts`.
