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
