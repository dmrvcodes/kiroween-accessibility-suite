# Release validation plan

Status as of 2026-12-04: CI, hosted fake-provider and live Deepgram flows, the published judge ZIPs, Captions → Reader handoff, automated browser accessibility and two-stream gateway admission have been checked. See the [judge deployment status](../judging/deployment.md), [release ZIP smoke](../verification/2026-12-04-release-zip-hosted-smoke.md) and [parallel admission record](../verification/2026-12-04-hosted-parallel-streams.md). VoiceOver/NVDA, representative learners, simultaneous audio quality and the final video remain open. The detailed cases below are the test plan; their presence does not mean each has run.

## Release gates

| Gate | Required evidence | Pass condition |
| --- | --- | --- |
| CI | GitHub Actions run for the exact release commit | Typecheck, unit/property tests, build and branded Chrome E2E all pass. |
| Hosted staging | Render deploy records, HTTPS smoke results, redacted gateway logs | Demo and gateway are reachable; health is healthy; WSS session succeeds with the fake provider. |
| Live speech | Judge build ID, Deepgram session log codes, scored spoken sample | Real speech produces intelligible interim/final captions with measured latency and no fake-provider output. |
| Accessibility | Keyboard checklist, VoiceOver and NVDA notes, zoom screenshots, axe output | No blocking focus, announcement, contrast or reflow defects in the tested flows. |
| Recovery and Reader | Evidence for pause/recovery/source navigation/export/import/resume/TTS | A user can recover a missed caption and continue listening from the selected point in Reader. |
| Resilience | Fault-injection observations, cleanup and soak report | Stop always releases resources; reconnect is bounded and does not duplicate finals; service limits remain controlled. |
| Privacy and access | Redacted configuration review and participant consent | No secrets or audio/transcripts in logs; access grant is bounded; participants know when audio leaves the device. |

Do not call staging fake-provider output “speech recognition.” Keep test artifacts, extension ID, commit SHA, browser/OS versions and timestamps together. Remove access codes, provider keys, credentials, personal audio and transcript text from shared evidence.

## 0. Freeze the candidate

Record the Git SHA, CI run URL, Render deploy IDs, extension ZIP hashes, manifest version and hosted URLs. Confirm the judge package is built with .env.judge.local, not the staging file. Confirm the gateway uses NODE_ENV=production, Deepgram, the stable extension ID, a non-empty access hash, a strong credential secret, a grant expiry and finite audio/session quotas. Verify that no .env.*.local, code hash, access code or provider key is tracked or inside either ZIP.

## 1. Hosted service smoke checks

1. Open the demo origin over HTTPS. Check /, /article.html, the video and all static assets return successfully; confirm no mixed-content requests or broken media.
2. Call the gateway /health over HTTPS. It must return its liveness response without counters, grant details, credentials or provider secrets.
3. From the built extension, verify the credential exchange uses HTTPS and the stream URL is WSS. Inspect the built Captions manifest: it must include only the gateway host permission, the fixed extension key and the expected minimum Chrome version.
4. Establish a WSS connection with a valid staging access code and the staging extension. Confirm stream.ready, scripted interim/final sample captions, and normal Stop. Repeat after leaving the free service idle for at least 15 minutes; record cold-start time separately from steady-state latency.
5. Confirm Render's checksPass deployment follows the successful GitHub CI run and that a failed CI check does not deploy the commit.

Evidence: sanitized HTTP status/headers, WSS event timestamps without credentials, manifest permission excerpt, Render deploy status, cold-start and warm-start durations.

## 2. Gateway authentication, protocol and privacy

Run each case against the remote staging gateway before changing it to Deepgram:

| Case | Action | Expected result |
| --- | --- | --- |
| Valid code | Exchange the invited code once, configure a stream, send valid audio | Short-lived credential is returned with Cache-Control: no-store; stream becomes ready. |
| Invalid/expired code | Submit a wrong code and a code after grant expiry | Typed rejection; no credential; response does not echo the code. |
| Rate limiting | Exceed configured exchange burst/rate | Typed rate_limited; service remains available. |
| Origin allowlist | Connect with a web origin, no origin, malformed extension origin and a different extension ID | WebSocket rejected before provider admission. |
| Credential tampering | Modify, expire, replay or omit the stream credential | Rejected as unauthorized; no provider session is opened. |
| Concurrency | Open a second stream under the same grant | Rejected at the grant limit; one active session remains. |
| Audio quota | Stream up to and beyond the grant quota | The quota-reaching frame is not forwarded; later exchange/admission is refused. |
| Protocol abuse | Wrong version, stale session, duplicate sequence, malformed header, oversized frame, audio before ready | Typed terminal reason and close; process stays healthy. |
| Logging | Search Render logs during all cases | No raw audio, transcript text, access code, hash, credential, HMAC secret or grant identifier. |
| Shutdown | Restart the gateway during an active stream | Client detects loss, marks the missing interval, reconnects only within policy or reaches a clear terminal state. |

Check /health before and after the run. Confirm HTTP responses are not cached, log request bodies are disabled and the fake provider path makes no outbound ASR request. For the live deployment, repeat authentication and logging cases with the Deepgram adapter and verify that only the server holds the provider key.

## 3. Captions capture and missed-moment recovery

Use a clean Chrome profile and the hosted staging package first. Repeat the same sequence with the live judge package after Deepgram is configured.

1. Install both unpacked extensions. Confirm the Captions ID equals the gateway allowlist and no unrelated site-access permission appears.
2. On the controlled demo, invoke Captions from the toolbar. Unlock with the grant, verify focus moves to the consent checkbox, then start. Start without consent must not open capture or send audio.
3. Verify the tab's playback remains audible while the capture indicator is active. Close and reopen the side panel; capture must have one owner and continue without duplicate streams.
4. With staging, confirm the panel says sample captions, then observe provisional text replaced by finalized text. With Deepgram, use known spoken sentences and record phrase-end-to-final-caption latency and transcript accuracy. Never count fake output as ASR evidence.
5. Activate Recover missed moment after enough final captions. Confirm the last 45 seconds freeze, newer-final count advances, focus lands on the recovery heading, and the frozen rows do not move while new captions arrive.
6. Navigate to a mapped point in the controlled demo. Confirm video position changes only after the user activates the button and playback remains in its prior play/pause state. Pause, seek and change speed across speech to confirm unmapped captions explain why navigation is unavailable.
7. Stop during streaming and again during reconnect. Verify state becomes terminal once; the tab-capture indicator, tracks, AudioContext, worklet, timers and WebSocket are released. A second Stop is harmless.
8. Close the captured tab and simulate a gateway outage. Confirm a gap is visible, reconnect attempts remain within the documented 4-attempt/30-second bound, and recovered finals are not duplicated.

Provisional live-path target: measure first interim and finalization p50/p95 on at least 10 known utterances; use p95 finalization at or below 4 seconds as the initial release target and review any miss with a user tester. Report word error rate against the supplied script rather than relying on subjective “looks right.” Treat these as product targets to confirm, not results already achieved.

## 4. Transcript archive and Reader handoff

1. Finish and stop a Captions session; reopen it from the saved transcript library after closing and reopening the panel.
2. Search exact text and partial terms, choose a result, create a labeled bookmark, restart Chrome, and verify the transcript and bookmark remain in local storage.
3. Export the full transcript and export from a recovery selection. Inspect the JSON for allowlisted fields only: no audio, access code, credential, provider key, private page query or provisional text.
4. Import into Reader. Verify chronological captions, source time labels, gap blocks and bookmark association. Continue from must focus the selected resume block and announce its position; Play must speak from that block.
5. Test a malformed file, unsupported version, broken reference, duplicate document ID, file over 5 MB and a bundle containing hostile markup. Each failure must make no partial write and must not render imported HTML as executable markup.
6. Verify Reader's extract, heading navigation, document search, bookmarks, speech play/pause/resume/stop and saved-document restart behavior independently of Captions.

## 5. Accessibility and participant sessions

Run at normal scale, 200% zoom, 400% zoom, 320 CSS px width, increased text spacing, reduced motion and OS high-contrast settings. Capture screenshots of Captions active/recovery/library and Reader reading/search/import states. Verify no horizontal scrolling, clipped controls or focus loss.

- Keyboard: install, open toolbar action, unlock, consent, start/stop, recovery, search, bookmark, export, Reader import/resume and TTS without a pointer. Focus is always visible and returns to the activating control when a transient view closes.
- VoiceOver (macOS): verify headings/landmarks, field descriptions/errors, one final-caption announcement, opt-in provisional announcements, recovery count, source-navigation result, import/export status and Reader speech controls.
- NVDA (Windows): repeat the same primary task; verify live-region verbosity does not interrupt reading and no control name is duplicated or missing.
- Automated accessibility: run axe on stable rendered states. Record any contrast exclusions from jsdom and separately measure contrast in the browser; automated DOM checks do not replace the screen-reader pass.
- Representative users: one weak-vision participant and one Deaf/hard-of-hearing participant, with consent and a short task script. Observe independently whether they can recover a missed moment, identify where it came from, and continue in Reader. Do not collect personal speech unless the participant opts in; delete recordings after scoring.

Log each issue with exact build SHA, browser/OS/assistive-technology versions, reproduction steps, expected/observed result, severity and redacted evidence. Fix blockers before recording the final demo.

## 6. Failure, load and soak

- Run 10 fresh end-to-end sessions with the fake provider; repeat at least 5 with live Deepgram. Include normal Stop, tab close, panel reopen, browser restart, gateway restart, network loss and provider 401/429/5xx/timeout paths.
- Hold one live session for 20 minutes, then Stop. Record finals, gaps, reconnect count, heap/RSS trend, CPU, gateway logs and cleanup time. Memory and queue size must stay bounded; Stop must release the grant and process slot.
- Run concurrent sessions up to the declared gateway limit, then one over the limit. Confirm rejection is isolated and an accepted stream's latency does not exceed the agreed target.
- Observe the free Render instance during idle sleep, cold wake, active WSS heartbeat and platform restart. Treat cold wake as a staging limitation; upgrade to an always-on plan before judge traffic if its delay threatens the live demo.
- For Deepgram, inspect usage after the session and compare charged audio duration with the grant quota. Stop tests immediately if provider spend exceeds the team-set limit.

## 7. Closeout checklist

- [x] GitHub Actions CI passed for release SHA `1fcff60`; the final release assets were downloaded and SHA-256 matched the hosted-tested ZIPs. Render's Blueprint config sync can deploy before checksPass CI, so its deploy timing is tracked separately.
- [x] Render static demo and gateway smoke checks are green; HTTPS/WSS and host permissions match the judge build.
- [x] Staging and live-provider runs are separately labeled; no fake caption is presented as recognized speech.
- [ ] VoiceOver and NVDA primary paths pass; Edge is either verified or explicitly excluded from the tested browser matrix.
- [ ] No unresolved critical/high defect in capture, Stop cleanup, transcript persistence, privacy or Reader resume.
- [x] Grant expiry, two-stream concurrency and audio quota are set; the judge build gets demo access after consent and Start, without a code field.
- [ ] Public demo video, README, accessibility statement, Kiro usage description and user-owned media rights match what was actually tested.
