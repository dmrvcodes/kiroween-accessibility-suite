# Captions Design

## Runtime architecture

```text
toolbar action
  -> service worker: capture/session coordinator
      -> offscreen document: MediaStream + AudioWorklet + WebSocket
          <-> speech gateway: auth/quota/provider adapter
              <-> speech provider streaming API
      -> side panel: captions, transcript, search, preferences
      -> content script: controlled HTML5 media observation/navigation
```

Use WXT and Manifest V3. Required Chrome capabilities are `tabCapture`, `offscreen`, `sidePanel`, `activeTab`, `scripting` and storage. Keep the permission list synchronized with implemented behavior and describe every permission in the README.

## Suggested source structure

```text
apps/captions/
  entrypoints/
    background.ts
    content.ts
    offscreen/
      index.html
      main.ts
    sidepanel/
      index.html
      main.tsx
  src/
    protocol/
      runtime-messages.ts
      gateway-messages.ts
    session/
      capture-session.ts
      session-reducer.ts
    audio/
      audio-capture.ts
      pcm-worklet.ts
      bounded-audio-buffer.ts
    transcript/
      transcript-reducer.ts
      transcript-store.ts
    media/
      media-observer.ts
      time-mapping.ts
    captions/
      captions-app.tsx
      live-caption.tsx
      transcript-view.tsx
      session-controls.tsx

apps/speech-gateway/src/
  auth/
  quota/
  sessions/
  providers/
  protocol/
  server.ts
```

## Capture lifecycle

Represent capture as a discriminated state machine:

```text
stopped
  -> requesting
  -> connecting
  -> streaming
  -> reconnecting -> streaming
  -> stopping
  -> stopped

requesting/connecting/streaming/reconnecting -> failed -> stopped
```

Only the service worker accepts Start/Stop intents. It assigns a unique session ID and coordinates the offscreen document. All messages include the session ID; receivers ignore messages from stale sessions.

The offscreen document owns one active media stream. It reconnects the captured audio into an `AudioContext` destination so playback continues. An AudioWorklet converts frames to the negotiated PCM format and feeds a bounded in-memory queue. Stop closes media tracks, worklet, audio context and socket in a defined order and remains idempotent.

## Extension messaging

Define and validate messages such as:

```ts
type RuntimeMessage =
  | { type: "session.start"; tabId: number }
  | { type: "session.stop"; sessionId: string }
  | { type: "session.state"; sessionId: string; state: SessionState }
  | { type: "transcript.event"; sessionId: string; event: TranscriptEvent }
  | { type: "media.epoch"; sessionId: string; epoch: MediaEpoch };
```

Validate runtime and gateway messages at receipt. Do not depend on unvalidated `unknown` data or implicit message shapes.

## Audio transport

Start with PCM16 mono. Derive the real `AudioContext.sampleRate`; include it during gateway negotiation. Use monotonically increasing audio sequence numbers. Bound the client queue by time and bytes. The queue may hold a short reconnect window but never persist audio to disk.

If frames are dropped, emit a gap with capture time boundaries. Do not pretend that a subsequent transcript is continuous.

## Gateway protocol

Use a versioned WebSocket protocol:

1. Client connects with a short-lived signed session credential.
2. Client sends `stream.configure` containing protocol version, session ID, encoding, sample rate and language.
3. Server acknowledges the supported configuration before accepting audio frames.
4. Server normalizes provider messages into versioned transcript events.
5. Either peer can send a typed terminal reason before close.

The gateway owns provider credentials and adapter translation. Define `SpeechProviderSession` with `write`, `close` and event subscription behavior. Keep provider SDK types out of the extension protocol.

## Stream startup deadlines

Three nested timers bound how long a new stream may take to reach `stream.ready` (C-5):

| Timer | Owner | Bound | Starts | Outcome when it fires |
|-------|-------|-------|--------|-----------------------|
| Provider open | Deepgram adapter (`openTimeoutMs`) | 10 s | upstream socket creation | open rejected with reason `open_timeout`; the gateway ends the stream with `provider_unavailable` and logs the reason code |
| Gateway opening deadline | `StreamSession` (`openingTimeoutMs`) | 12 s | accepted `stream.configure` | `stream.end` `provider_unavailable` "The speech provider did not start in time.", close 1011; grant lease and process slot released; a provider that opens later is closed once |
| Client ready wait | Captions offscreen gateway client (`GATEWAY_READY_TIMEOUT_MS`) | 18 s | client socket creation | local `socket_failed` (`ready_timeout`) |

The contract is **10 s < 12 s < 18 s**. Each bound must exceed the one inside it. If an outer timer fired first, it would end the stream with a less specific reason and hide the inner timer's diagnosis. The original defect showed this: the 5 s configure deadline kept running during provider opening, so a Deepgram open that took longer than about 5 s ended as `not_configured`, and the adapter's own 10 s `open_timeout` could never report. The gateway therefore cancels the configure deadline when it accepts `stream.configure` and arms the opening deadline in the same step. The opening deadline also bounds the authorizer and slot steps and providers without their own timeout. The client waits longer than the gateway so that the gateway's typed `provider_unavailable` reaches the user instead of a generic local timeout. The 6 s margin covers connection setup, TLS and the configure round trip. The configure deadline (5 s from socket open) is unchanged and still bounds clients that never configure. These bounds are fixed in code, not environment variables, so a deployment cannot break their order.

These timers assume a running gateway. The hosted staging gateway uses Render's free plan, which puts the service to sleep after 15 minutes without traffic. The next request waits while the service starts again, which takes about 30–120 s and is longer than every bound above. A cold start must not surface as a false provider or connection failure. The gateway wake loop (Task 15.c) handles the cold start, including the C-3 status message and keeping the access code from having to be re-entered. The startup deadlines are not meant to absorb a wake and only bound a stream to a gateway that is already running.

### Gateway wake loop

The service worker runs the wake loop (`src/access/gateway-wake.ts`) before the access-code exchange and before a new capture (C-3):

1. One `GET /health` with a 3 s timeout. A 2xx JSON body with `status: "ok"` and `service: "speech-gateway"` counts as an answer; anything else, including an HTML page, is a miss. A running gateway answers here, and the user sees no extra status.
2. After a miss, the panel says "Starting the caption service. This can take up to a minute." (`exchanging` with `waking: true` for Unlock, `requesting` with `waking: true` for Start). Captions then repeats an 8 s probe and a 2 s pause. Before each probe it calls an extension API so that the MV3 service worker is not stopped as idle; each probe also stays below Chrome's 30 s limit for a pending fetch.
3. The wait ends when the gateway answers, after 90 s from the first probe, or at once when the user stops. No probe or pause runs past the 90 s budget.

Unlock sends the code only after an answer; otherwise it ends with `gateway_unreachable`, and the typed code stays in the field for a one-activation retry. Start waits after reading the credential and before requesting the tab-capture stream ID, which expires within seconds. Stop, tab close or a failure aborts the wait through the session's `AbortController`, so no stream ID is requested and the session stops once. A Start wait without an answer ends with `socket_failed`, whose text already says to wait and start again. Nothing retries without a new user action (C-1). The 18 s ready wait above then covers only provider opening.

When a side panel view opens, the service worker also sends one non-blocking pre-warm `GET /health` (60 s timeout, at most one in flight and one per 60 s, no user data, result ignored), so a sleeping service starts waking before the user unlocks or starts. `panel.initialize` carries `reason: "open" | "reconnect"`; Chrome stops an idle worker about every 30 s while a panel stays open and the panel reconnects, and those reconnects never pre-warm, so an open panel cannot keep the free hosted gateway awake.

## Access grants and quotas

For MVP, an invited user enters an access code once. Exchange it over HTTPS for a signed, short-lived stream credential. Store only the resulting short-lived credential in extension session storage. The gateway stores hashed grant identifiers and quota counters.

Reserve concurrent capacity atomically when a stream begins. Release it idempotently on normal close, disconnect, timeout or process recovery. Enforce maximum frame size, session duration and total audio seconds.

## Transcript reducer

Key transcript state by `(sessionId, segmentId)`. Accept a revision only if it is newer than the stored revision. A final segment is terminal. A later duplicate or older event is ignored. Conflicting text after finalization becomes a diagnostic event and must not silently modify the saved transcript.

Keep interim segments in memory. Persist only final segments and gaps. Convert final segments into shared caption blocks with stable IDs derived from session and segment identifiers.

## Media-time mapping

Store epochs:

```ts
interface MediaEpoch {
  readonly captureStartSeconds: number;
  readonly mediaStartSeconds: number;
  readonly playbackRate: number;
  readonly endedAtCaptureSeconds?: number;
}
```

Pause closes the active mapping interval. Resume, seek and rate change start a new epoch. Map only a segment range wholly covered by a compatible epoch or a defined set of intervals. Attach a confidence/status field so the UI can disable navigation when the mapping is ambiguous.

Limit active media observation to the controlled demo adapter first. General HTML5 support may follow evidence from the spike.

## Reconnection

Use exponential backoff with jitter, a small maximum attempt count and a total reconnect deadline. Stop cancels timers. When the buffer cannot retain audio until reconnection, drop the oldest whole range and emit an explicit gap. After policy exhaustion, finish the local document and require manual restart.

## Presentation

The side panel contains a descriptive heading, capture controls, text status, current caption, preferences and transcript/search views. Use a polite live region for session status. The current caption itself is not an assertive live region by default because rapid revisions can overwhelm screen readers.

During capture, compact the session controls and hold the current-caption region at a fixed block size. Long provisional text scrolls inside a keyboard-focusable, labelled region, so its revisions do not move later actions. After an export, the user can explicitly copy the same validated JSON bundle and paste it in Reader. The file download remains available if clipboard access fails; copying does not start without the user's action.

## Missed-moment recovery

The side panel provides a `Recover missed moment` action during an active session. At activation, it snapshots an end boundary and shows the preceding 45 seconds of finalized blocks and explicit gaps. It does not include provisional text because it can change.

New finalized blocks continue through the normal reducer while recovery is open. The recovery view keeps its scroll position and focus. It exposes a count such as `3 newer caption blocks are available`; `Return to live captions` is the only action that changes the view to the current position.

The recovery view may navigate to the first mapped finalized block only when the media-time mapping is eligible. It displays a disabled explanation for unmapped ranges. Exporting from recovery passes the user's selected finalized block as the optional portable resume target; Reader uses it as an initial position after explicit import.

## Testing

- Pure reducer tests and property-based event-order tests.
- Fake-clock lifecycle tests for reconnect and Stop.
- Gateway integration tests with a fake provider.
- Browser tests with controlled prerecorded speech in `apps/demo`.
- A 20-minute soak test checking duplication, cleanup and memory trend.
- Keyboard, zoom, axe-core, VoiceOver and NVDA evaluation.
