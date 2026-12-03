# Speech Gateway

WebSocket boundary between Captions and the configured speech-to-text provider. Provider keys stay on the server and are never shipped in a browser extension.

Implementation is driven by `.kiro/specs/captions/` (Task 5: endpoints, negotiation, limits, fake provider; Task 6: access grants, credentials and quotas; Task 7: the Deepgram provider adapter).

## Run locally

```sh
# 1. Create a demo access code and its hash (the code goes to stderr, the hash to stdout).
pnpm --silent --filter @accessibility/speech-gateway hash-code --generate > /tmp/code-hash
# 2. Start the gateway with the hash (never the code) in its environment.
SPEECH_GATEWAY_ACCESS_CODE_HASHES="$(cat /tmp/code-hash)" pnpm dev:gateway
curl http://127.0.0.1:8787/health
curl -H 'content-type: application/json' -d '{"accessCode":"<the code>"}' http://127.0.0.1:8787/v1/session-credentials
pnpm --filter @accessibility/speech-gateway build   # bundles src to dist/index.js (esbuild)
pnpm --filter @accessibility/speech-gateway start   # runs the bundle
```

The development gateway uses the **deterministic fake provider**: every 2 s of received audio becomes one scripted caption segment, with interim revisions every 0.5 s. No speech recognition runs and no audio leaves the machine.

## Speech providers

| `SPEECH_PROVIDER` | Behavior |
|-------------------|----------|
| `fake` (default) | Deterministic scripted captions for development and tests. Refused when `NODE_ENV=production` unless `SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER=true`, which logs a warning at startup (for a judged demo without a provider account). |
| `deepgram` | Deepgram live streaming (`wss://api.deepgram.com/v1/listen`). Requires `DEEPGRAM_API_KEY`. Audio leaves the gateway for Deepgram, so the Captions disclosure applies. |

Deepgram adapter (`src/providers/deepgram/`):

- **Format.** Accepts `pcm_s16le` mono at 8,000–48,000 Hz, sent as `encoding=linear16&sample_rate=<negotiated>&channels=1&language=en&interim_results=true&punctuate=true&smart_format=true&model=<DEEPGRAM_MODEL>`. Other rates end with `unsupported_sample_rate` during negotiation, before any credential, slot or upstream connection is used.
- **Key.** Held in a `Secret` that serializes and inspects as `[redacted]`; it is revealed only into the upstream `Authorization: Token …` header. It never appears in URLs, logs, `/health` or messages to clients.
- **Results.** A non-final `Results` revises the current gateway segment (`interim`); `is_final: true` ends it (`final`) and the next result opens a new segment. Empty transcripts are dropped; an empty final after a shown interim is forwarded as an empty `final` so the client removes the provisional text. `start`/`duration` are seconds of received audio and are mapped to capture time by the same `CaptureTimeline` as the fake provider. `Metadata`, `UtteranceEnd`, `SpeechStarted` and unknown types are ignored.
- **Failures.** Every message is validated with Zod. Malformed messages, `Error` messages, abnormal closes, send failures and upstream back-pressure (1 MiB unsent) end the stream with `provider_error`. A refused upgrade (401/403 `auth_rejected`, 402 `payment_required`, 429 `rate_limited`, 5xx `provider_server_error`, other `request_rejected`), network errors and a 10 s open timeout end it with `provider_unavailable`; a normal provider close also ends it with `provider_unavailable`. Only the reason code is logged; provider bodies, close reasons and descriptions are discarded.
- **Silence and close.** `KeepAlive` is sent after 3 s without audio (Deepgram closes after 10 s). Ending a stream sends `CloseStream`, waits up to 1.5 s for the server to flush and close, then terminates the socket; the socket is released once. Results flushed after `CloseStream` are discarded because the client stream has already ended.
- **Live check (2026-12-03):** a local gateway with this adapter transcribed a 54-second synthetic narration (140 words) with one word error; finals arrived 0.22 s (p50) after each phrase ([record](../../docs/verification/2026-12-03-deepgram-local.md)). That run used a Node protocol client, not the browser extension. The unit tests still exercise the adapter through a fake transport against the documented message shapes.

## Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /health` | Liveness: `{status, service, protocolVersion, provider}`. No secrets, counters or session details. |
| `POST /v1/session-credentials` | Exchanges `{accessCode}` for `{protocolVersion, credential, expiresAt}` (201). Grants mode only. |
| `GET /stream` (WebSocket) | One protocol-v1 stream per socket. |

## Protocol

The contract is `@accessibility/core/speech-protocol` (`packages/core/src/speech-protocol/`), shared with the Captions extension. Summary:

1. The client sends `stream.configure` (`protocolVersion: 1`, `sessionId`, `encoding: "pcm_s16le"`, `channels: 1`, `sampleRateHz`, `language: "en"`, `credential`).
2. The gateway admits the stream (credential and grant capacity, process slot, provider) and replies `stream.ready` (`seq` 0). Audio before `stream.ready` is rejected.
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
| `unauthorized` | Credential missing, malformed, tampered or expired, or its grant expired or is unknown | 1008 |
| `concurrency_limit` | The credential's grant already has `SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS` live streams | 1013 |
| `quota_exhausted` | The grant's received-audio quota is used up (at admission, or mid-stream on the frame that reaches it) | 1008 |
| `idle_timeout` | No client message for the idle timeout | 1008 |
| `session_duration_exceeded` | Wall-clock time since `stream.ready`, or received audio, exceeds the maximum; also when the grant expires during a stream | 1008 |
| `provider_unavailable` | Provider could not be opened, did not open within 12 s of an accepted `stream.configure` ("The speech provider did not start in time."), or ended the stream itself | 1011 |
| `provider_error` | Provider failed mid-stream | 1011 |
| `server_shutdown` | Gateway is stopping | 1001 |

Messages larger than the protocol maximum (1 MiB) are cut off by the WebSocket library with close code 1009 and no `stream.end`.

Startup deadlines are fixed, not environment variables, because they must stay ordered: the Deepgram adapter's open timeout (10 s) < the gateway opening deadline (12 s, from an accepted `stream.configure` to `stream.ready`) < the Captions client's stream-ready wait (must exceed 12 s; Captions Task 15.b sets it to 18 s). The configure deadline (5 s, from socket open) is cancelled when `stream.configure` is accepted and replaced by the opening deadline. A provider that finishes opening after the opening deadline is closed once, and the grant lease and process slot are released when the deadline ends the stream.

## Configuration

| Variable | Default | Notes |
|----------|---------|-------|
| `SPEECH_GATEWAY_HOST` | `127.0.0.1` | Loopback by default. |
| `SPEECH_GATEWAY_PORT` | `8787` | Overrides the platform-provided `PORT` when set. |
| `SPEECH_PROVIDER` | `fake` | `fake` or `deepgram`; see [Speech providers](#speech-providers). |
| `SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER` | `false` | `true` lets `NODE_ENV=production` run the fake provider. |
| `DEEPGRAM_API_KEY` | empty | Required only for `deepgram`. Never logged or sent to clients. |
| `DEEPGRAM_MODEL` | `nova-3` | Deepgram model name. |
| `SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS` | empty | Comma-separated extension IDs. Empty allows any well-formed `chrome-extension://` origin, **only when `NODE_ENV` is not `production`**; production refuses to start without IDs. Web origins and missing origins are always rejected. |
| `SPEECH_GATEWAY_MAX_FRAME_BYTES` | `65536` | At most 1 MiB. |
| `SPEECH_GATEWAY_MAX_SESSION_SECONDS` | `1800` | Wall clock and received audio per stream. |
| `SPEECH_GATEWAY_IDLE_TIMEOUT_SECONDS` | `15` | |
| `SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS` | `4` | Process-wide, across all grants. |
| `SPEECH_GATEWAY_ACCESS_CODE_HASHES` | empty | Comma-separated scrypt hashes from `hash-code`, one grant each. **Required in production.** Empty in development starts the gateway with a warning, and every exchange is rejected. |
| `SPEECH_GATEWAY_CREDENTIAL_SECRET` | empty | HMAC-SHA256 key for credentials, at least 32 characters (`openssl rand -base64 48`). **Required in production.** Empty in development means a random key per process. |
| `SPEECH_GATEWAY_CREDENTIAL_TTL_SECONDS` | `1800` | Credential lifetime; capped at grant expiry. |
| `SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS` | `1` | Live streams per grant. |
| `SPEECH_GATEWAY_GRANT_AUDIO_SECONDS` | `3600` | Received audio per grant, across all its streams. |
| `SPEECH_GATEWAY_GRANT_EXPIRES_AT` | empty | Optional ISO 8601 date-time after which every grant is refused and live streams end. |
| `SPEECH_GATEWAY_EXCHANGE_ATTEMPTS_PER_MINUTE` | `5` | Exchange attempts per client address (burst of 5). |
| `SPEECH_GATEWAY_DEV_ALLOW_ALL` | `false` | `true` admits streams without credentials and removes the exchange route. Development only; refused when `NODE_ENV=production`. The Captions extension always uses the exchange, so it needs grants mode. |

An origin header only stops web pages; non-browser clients can forge it. Authentication is the stream credential.

## Access grants

- **Access codes are stored only as hashes.** `hash-code` derives `scrypt:<log2 N>:<r>:<p>:<salt>:<key>` (N = 2^15, r = 8, p = 1, 16-byte random salt, 32-byte key). scrypt is salted and memory-hard, so equal codes hash differently and a leaked configuration is costly to brute-force; no extra pepper is used. The code is read from stdin (or generated with `--generate`), never from arguments, so it stays out of shell history. Colons keep the value safe to paste into a shell or `.env` file.
- **Exchange.** `POST /v1/session-credentials` with `{"accessCode": "..."}` (JSON, at most 1 KiB). Order: origin check (a present `Origin` must be an allowed extension origin; a missing one, as from curl, is allowed because the code is the authentication), per-address token bucket (5 attempts, refilling 5 per minute; `429 rate_limited` with `Retry-After`), body validation (`400 invalid_request`), then scrypt verification against every configured hash without early exit. Results: `201 {protocolVersion, credential, expiresAt}`, `401 invalid_access_code`, `403 grant_expired`, `403 quota_exhausted`, `403 origin_not_allowed`. Every response has `Cache-Control: no-store`. The extension's service worker calls this with a host permission for the gateway origin, so no CORS headers are served. A hosted gateway must be served over HTTPS (TLS terminated in front of it).
- **Credential.** `sc1.<base64url JSON {g, exp, n}>.<base64url HMAC-SHA256>`: grant ID (a SHA-256 of the configured hash, not the code), expiry in epoch milliseconds, random nonce. The MAC is checked with `timingSafeEqual` before the payload is parsed. It is presented in `stream.configure.credential`: browsers cannot set an `Authorization` header on a WebSocket, and the first message keeps it out of URLs and `Sec-WebSocket-Protocol` headers that proxies commonly log.
- **Admission is atomic.** The grant authorizer verifies the credential and reserves a grant stream slot in one synchronous step, before any process slot is taken, so parallel admissions cannot both take a grant's last slot and unauthenticated clients never hold a process slot. Credential expiry is checked at admission; a live stream is not cut off when its credential lapses, but it ends when its grant expires.
- **Quota.** Each accepted audio frame adds `sampleCount / sampleRateHz` to the grant's used audio, shared by all its streams. The frame that reaches the quota is not forwarded; the stream ends with `quota_exhausted`, and later admissions and exchanges for the grant are refused.
- **Release.** The grant slot is released exactly once when a stream ends for any reason: client `stream.end`, disconnect, idle or duration timeout, provider error, rejection after admission, or shutdown.
- **Restart semantics (no server persistence in the MVP).** Grants, used audio, active-stream counts and rate-limit buckets live in process memory behind the `GrantStore` port and reset on restart, so a restart gives every grant its full quota again. With a configured secret, unexpired credentials stay valid across a restart; with the development random secret they do not. A persistent or multi-instance adapter must keep the reservation a single conditional update.
- **Never logged:** access codes, hashes, the credential secret, credentials, grant IDs. Exchange outcomes are logged as codes only (`issued`, `invalid_access_code`, …); the exchange route's request logging is off.

## Cleanup and privacy

- A stream ends exactly once (client `stream.end`, disconnect, rejection, limit, provider error or shutdown). Ending clears its timers, closes the provider session once, and releases the grant lease and process slot once.
- Logs contain end codes and counts (frames, bytes, transcript events, duration) only. They never contain audio, transcript text, session IDs or credentials. Fastify request logging is off for both routes.
- Audio is forwarded to the provider and discarded; transcripts are not stored on the server.

## Source layout

```text
src/
  index.ts            entry point (config, access, provider, listen, signals)
  server.ts           Fastify app: /health, /v1/session-credentials, /stream, shutdown
  config.ts           environment parsing, limits and access settings
  auth/               access-code hashes, credential signer, GrantStore + in-memory adapter,
                      grant authorizer, exchange, rate limiter, dev-only allow-all
  cli/hash-code.ts    `pnpm --filter @accessibility/speech-gateway hash-code`
  protocol/           origin policy, configure negotiation, frame validation
  sessions/           StreamSession lifecycle, slots, capture-time mapping, transcript normalization, scheduler
  providers/          SpeechProvider port, deterministic fake provider, provider factory,
                      deepgram/ (adapter, message validation, upstream socket port)
  secret.ts           redacting holder for the provider key
```
