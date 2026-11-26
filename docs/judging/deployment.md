# Judge deployment runbook

Status: deployment preparation only. No cloud account, service, domain, access code or paid provider has been created by this document.

## Required public services

Deploy `apps/demo/dist/` as a static site and `apps/speech-gateway` as a long-running Node service. The gateway must be reachable over HTTPS/WSS and remain available for the full judging period. The Captions extension currently exchanges access codes over HTTPS and streams PCM over WSS. Do not expose the development loopback endpoints to judges.

The gateway is single-process for the MVP. Its grant counters and used-audio quota are in memory and reset after a process restart. Keep the service to one instance unless the grant store is moved to an atomic shared store; do not horizontally scale this build.

## Captions judge build

1. Copy `apps/captions/.env.judge.example` to `apps/captions/.env.judge.local`.
2. Set:
   - `WXT_GATEWAY_BASE_URL` to the HTTPS origin of the gateway;
   - `WXT_DEMO_MEDIA_ORIGIN` to the HTTPS origin serving `apps/demo/dist/`;
   - `WXT_SPEECH_PROVIDER=deepgram`.
3. Build with `pnpm --filter @accessibility/captions build:judge`; package with `pnpm --filter @accessibility/captions zip:judge`.
4. The judge build embeds the public extension key and has the stable ID `glhfgejoljbmglaffgpjhgkpgpmenimc`. This ID must match `SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS` on the gateway.

The embedded manifest key is public and is used to keep the ID stable for direct unpacked judge installs. It is not a Chrome Web Store signing key. Judges must extract the ZIP and load the extension directory as unpacked in Chrome. Do not publish this package to a store; store publication needs its own signing-key lifecycle.

Reader has no gateway dependency. Package it with `pnpm --filter @accessibility/reader zip:judge`. Build the static demo with `pnpm --filter @accessibility/demo build` and deploy its `dist/` directory at the origin used above.

## Gateway secrets and limits

Set these in the hosting provider's secret/configuration panel, never in the extension build or Git:

```text
NODE_ENV=production
SPEECH_GATEWAY_HOST=0.0.0.0
SPEECH_PROVIDER=deepgram
SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS=glhfgejoljbmglaffgpjhgkpgpmenimc
DEEPGRAM_API_KEY=<server-side secret>
SPEECH_GATEWAY_ACCESS_CODE_HASHES=<scrypt hash, never the plaintext code>
SPEECH_GATEWAY_CREDENTIAL_SECRET=<random secret of at least 32 characters>
SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS=1
SPEECH_GATEWAY_GRANT_AUDIO_SECONDS=<explicit bounded quota>
SPEECH_GATEWAY_GRANT_EXPIRES_AT=<no later than judging access end>
```

Use the hosting platform's assigned port. Keep one grant for judges with a clear, bounded quota; share the plaintext access code only in Devpost's judge-only testing instructions. Configure TLS termination so both credential exchange and WebSocket use HTTPS/WSS. Check the provider's current data-processing terms before enabling live access and describe that processing in the submission and disclosure.

## Judge access package

Provide on Devpost:

- a link to the public GitHub repository and a release containing both installable extension ZIPs;
- the HTTPS demo URL;
- the judge-only Captions access code and short installation/start instructions;
- a public YouTube demo under three minutes showing the real spoken-audio flow, recovery, source navigation, export and Reader resume/TTS;
- an English description and a factual Kiro-use write-up.

Before publishing a release, make sure the built Captions manifest contains the deployed host permission and the stable key, the gateway's allowed extension ID matches the ID above, and the demo is served at the configured origin. Do not label a fake-provider run as live transcription. The committed 90-second tone clip is useful for media-time navigation, but it contains no speech.

## Current external blockers

- No Deepgram API key is configured, so the provider adapter has not been exercised against the real service.
- No spoken user-owned recording exists in the committed demo. A recorded sample needs a clear license before public release.
- No hosting provider/domain is selected or deployed.
- No real Chrome/Edge judge package has been tested against remote services.
