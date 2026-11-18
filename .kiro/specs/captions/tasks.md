# Captions Tasks

- [ ] 1. Prove the highest-risk vertical slice
  - Scaffold WXT service worker, offscreen document and side panel entrypoints.
  - From a toolbar user gesture, capture selected-tab audio and preserve audible playback.
  - Stream a short session to a local fake gateway and display fake provisional/final events.
  - Verify Stop closes all media tracks and the socket.
  - Record browser versions, permissions and spike limitations in the implementation notes.
  - _Requirements: C-1, C-2, C-4, C-6_

- [ ] 2. Define and validate protocols
  - Add versioned runtime and gateway message schemas.
  - Include session IDs, segment IDs, revisions, sequence numbers and typed terminal reasons.
  - Reject malformed and stale-session messages.
  - _Requirements: C-2, C-3, C-4, C-12_

- [ ] 3. Implement capture session state machine
  - Make the service worker the Start/Stop coordinator.
  - Implement requesting, connecting, streaming, reconnecting, stopping, stopped and failed states.
  - Make Stop idempotent and protect all handlers from stale sessions.
  - Add fake-clock transition and cleanup tests.
  - _Requirements: C-1, C-2, C-5_

- [ ] 4. Implement bounded audio processing
  - Add an AudioWorklet that emits negotiated PCM16 mono frames with sequence and capture timing.
  - Preserve captured audio playback through the AudioContext destination.
  - Add a bounded in-memory queue and gap creation on overflow.
  - Never persist raw audio.
  - _Requirements: C-2, C-5, C-7, C-12_

- [ ] 5. Implement the speech gateway with a fake provider
  - Add health and WebSocket streaming endpoints.
  - Implement protocol negotiation, frame validation, session duration and cleanup.
  - Define the provider adapter and deterministic fake provider for integration tests.
  - Reject invalid origins, unsupported encodings and oversized frames.
  - _Requirements: C-3, C-5, C-12_

- [ ] 6. Implement access grants and quotas
  - Exchange a configured demo access code for a short-lived stream credential.
  - Store access codes only as hashes on the gateway.
  - Enforce credential expiry, concurrent streams and audio-duration quota atomically.
  - Release capacity after close, disconnect and timeout.
  - _Requirements: C-3, C-12_

- [ ] 7. Integrate the speech provider
  - Implement the first provider adapter behind `SpeechProviderSession`.
  - Negotiate actual sample rate and supported encoding.
  - Normalize provisional, final, error and close events into the gateway protocol.
  - Keep provider credentials and provider-specific payloads server-side.
  - _Requirements: C-3, C-4, C-5, C-12_

- [ ] 8. Implement deterministic transcript reduction
  - Replace provisional text only with newer revisions.
  - Finalize each segment once and ignore duplicate or older events.
  - Convert finalized segments and explicit gaps into shared document blocks.
  - Add property-based tests across reordered, duplicated and delayed events.
  - _Requirements: C-4, C-5, C-7_

- [ ] 9. Build the accessible side panel
  - Implement disclosure, Start/Stop, textual session state and current captions.
  - Distinguish provisional and final text with semantic text and visual styling.
  - Add caption size, foreground, background and reduced-motion preferences.
  - Keep focus stable and avoid announcing every interim revision.
  - _Requirements: C-1, C-6, C-11_

- [ ] 10. Implement reconnect and gap behavior
  - Add bounded backoff, jitter, deadline and cancellation.
  - Replay buffered audio only within the supported window.
  - Insert visible gaps for irrecoverably lost ranges.
  - Preserve finalized transcript and require manual restart after exhaustion.
  - _Requirements: C-5, C-6, C-7_

- [ ] 11. Implement local transcript, search and bookmarks
  - Persist finalized caption blocks and gaps in the Captions-specific database.
  - Restore active/completed transcript views after panel or browser restart where possible.
  - Add shared search and finalized-segment bookmarks.
  - _Requirements: C-7, C-8, C-11_

- [ ] 12. Implement controlled media time mapping
  - Add a demo HTML5 video with documented content rights.
  - Observe play, pause, seek and rate changes without altering playback.
  - Create mapping epochs and map eligible final segments to media time.
  - Implement keyboard-operable source navigation and disabled explanations.
  - Add property tests for pause, seek and rate-change sequences.
  - _Requirements: C-9, C-11_

- [ ] 13. Implement export to Reader
  - Export finalized captions, gaps, eligible bookmarks and source data through the shared transfer format.
  - Exclude provisional text, credentials and raw audio.
  - Verify the bundle imports successfully in Reader.
  - _Requirements: C-10, C-12_

- [ ] 14. Verify measured targets and accessibility
  - Run the 20-minute soak test and collect duplicate, cleanup, latency and memory results.
  - Automate the controlled acceptance scenario in Playwright.
  - Run axe-core and complete keyboard, VoiceOver and NVDA checklists.
  - Document test setup and any missed target honestly.
  - _Requirements: C-1, C-2, C-3, C-4, C-5, C-6, C-7, C-8, C-9, C-10, C-11, C-12_

- [ ] 15. Package Captions and gateway for judging
  - Produce an installable Chrome/Edge build and deploy the gateway with constrained demo grants.
  - Document installation, disclosure, permissions, provider processing and known limitations.
  - Verify the full scenario from a clean browser profile and a fresh grant.
  - _Requirements: C-1, C-2, C-3, C-6, C-9, C-10, C-11, C-12_

## Implementation notes

Add dated notes here when browser spikes, provider behavior or user testing changes the design.
