# Speech Gateway

WebSocket boundary between Captions and the configured speech-to-text provider. Provider keys stay on the server and are never shipped in a browser extension.

Implementation is driven by `.kiro/specs/captions/` (Task 5: endpoints, negotiation, limits, fake provider). Credentials, grants and quotas are Task 6; the first real provider is Task 7.

## Run locally

```sh
pnpm dev:gateway          # tsx watch, SPEECH_PROVIDER=fake, ws://127.0.0.1:8787/stream
curl http://127.0.0.1:8787/health
pnpm --filter @accessibility/speech-gateway build   # bundles src to dist/index.js (esbuild)
pnpm --filter @accessibility/speech-gateway start   # runs the bundle
```

The development gateway uses the **deterministic fake provider**: every 2 s of received audio becomes one scripted caption segment, with interim revisions every 0.5 s. No speech recognition runs and no audio leaves the machine.

## Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /health` | Liveness: `{status, service, protocolVersion, provider}`. No secrets, counters or session details. |
| `GET /stream` (WebSocket) | One protocol-v1 stream per socket. |

## Protocol

The contract is `@accessibility/core/speech-protocol` (`packages/core/src/speech-protocol/`), shared with the Captions extension. Summary:

1. The client sends `stream.configure` (`protocolVersion: 1`, `sessionId`, `encoding: "pcm_s16le"`, `channels: 1`, `sampleRateHz`, `language: "en"`).
2. The gateway admits the stream (process slot, authorizer, provider) and replies `stream.ready` (`seq` 0). Audio before `stream.ready` is rejected.
3. Each frame is an `audio.frame` text header followed by exactly one binary PCM message of `byteLength` bytes.
4. The gateway sends `transcript` events (`seg-N` segment IDs, per-segment revisions, capture-time ranges) with increasing `seq`.
5. The client may send `stream.end` (`client_stop`); the gateway closes with 1000. Every gateway-side rejection or limit sends a typed `stream.end` first.

| `stream.end` code | Cause | Close code |
|-------------------|-------|------------|
| `origin_not_allowed` | Origin is not an allowed `chrome-extension://` origin (sent before any message is read) | 1008 |
| `unsupported_version` | `protocolVersion` is not 1 | 1008 |
| `unsupported_encoding` | Encoding is not `pcm_s16le` or audio is not mono | 1008 |
| `unsupported_sample_rate` | Sample rate is not an integer within 8,000–96,000 Hz | 1008 |
| `invalid_configuration` | Other invalid configure fields, or a second configure | 1008 |
| `not_configured` | Audio before `stream.ready`, or no configure within 5 s | 1008 |
| `malformed_message` | Not JSON, or not a protocol-v1 client message | 1008 |
| `stale_session` | A message names another session | 1008 |
| `bad_sequence` | Header/payload size mismatch, payload without header, header without payload, duplicate or decreasing `seq`, overlapping capture timing | 1008 |
| `frame_too_large` | Audio frame above `SPEECH_GATEWAY_MAX_FRAME_BYTES`, or text message above 4 KiB | 1009 |
| `server_busy` | All process stream slots are in use | 1013 |
| `unauthorized` | Authorizer refused the stream (Task 6) | 1008 |
| `idle_timeout` | No client message for the idle timeout | 1008 |
| `session_duration_exceeded` | Wall-clock time since `stream.ready`, or received audio, exceeds the maximum | 1008 |
| `provider_unavailable` | Provider could not be opened or ended the stream itself | 1011 |
| `provider_error` | Provider failed mid-stream | 1011 |
| `server_shutdown` | Gateway is stopping | 1001 |

Messages larger than the protocol maximum (1 MiB) are cut off by the WebSocket library with close code 1009 and no `stream.end`.

## Configuration

| Variable | Default | Notes |
|----------|---------|-------|
| `SPEECH_GATEWAY_HOST` | `127.0.0.1` | Loopback by default. |
| `SPEECH_GATEWAY_PORT` | `8787` | |
| `SPEECH_PROVIDER` | `fake` | Only `fake` exists until Task 7. |
| `SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS` | empty | Comma-separated extension IDs. Empty allows any well-formed `chrome-extension://` origin, **only when `NODE_ENV` is not `production`**; production refuses to start without IDs. Web origins and missing origins are always rejected. |
| `SPEECH_GATEWAY_MAX_FRAME_BYTES` | `65536` | At most 1 MiB. |
| `SPEECH_GATEWAY_MAX_SESSION_SECONDS` | `1800` | Wall clock and received audio per stream. |
| `SPEECH_GATEWAY_IDLE_TIMEOUT_SECONDS` | `15` | |
| `SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS` | `4` | Process-wide; per-grant limits are Task 6. |

An origin header only stops web pages; non-browser clients can forge it. Authentication is the Task 6 credential. Until then the gateway uses a **development-only allow-all authorizer** that refuses to run with `NODE_ENV=production`, so this gateway cannot be hosted yet.

## Cleanup and privacy

- A stream ends exactly once (client `stream.end`, disconnect, rejection, limit, provider error or shutdown). Ending clears its timers, closes the provider session once, and releases the authorizer lease and process slot once.
- Logs contain end codes and counts (frames, bytes, transcript events, duration) only. They never contain audio, transcript text, session IDs or credentials. Fastify request logging is off for both routes.
- Audio is forwarded to the provider and discarded; transcripts are not stored on the server.

## Source layout

```text
src/
  index.ts            entry point (config, provider, dev authorizer, listen, signals)
  server.ts           Fastify app: /health, /stream, shutdown
  config.ts           environment parsing and limits
  auth/               StreamAuthorizer port + dev-only allow-all (Task 6 adds grants)
  protocol/           origin policy, configure negotiation, frame validation
  sessions/           StreamSession lifecycle, slots, capture-time mapping, transcript normalization, scheduler
  providers/          SpeechProvider port, deterministic fake provider, provider factory
```
