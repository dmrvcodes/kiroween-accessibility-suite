# Render staging deployment

This repository defines two Render services in [render.yaml](../../render.yaml): a free static demo and a free Node WebSocket gateway. The gateway starts in production access-control mode, accepts only the stable Captions extension ID and uses the deterministic fake provider. Staging proves the public HTTPS/WSS and browser-extension path without sending audio to Deepgram. It is not the live-recognition judging configuration.

## Connect the repository

1. In Render, connect the GitHub account that can access dmrvcodes/kiroween-accessibility-suite and create a Blueprint from the repository's main branch.
2. Review the two free services before applying the Blueprint. The gateway listens on 0.0.0.0 and uses the platform PORT; its health check is /health.
3. During initial Blueprint creation, Render asks for the two sync:false values. Generate a one-time code locally:

   ~~~sh
   pnpm --silent --filter @accessibility/speech-gateway hash-code --generate > /tmp/kiroween-access-hash
   ~~~

   The plaintext code is printed to the local terminal on stderr; the hash is written to /tmp/kiroween-access-hash. Enter only the hash as SPEECH_GATEWAY_ACCESS_CODE_HASHES. Keep the plaintext code in a password manager for invited testing. Never commit either value or paste them into chat.

4. Set SPEECH_GATEWAY_GRANT_EXPIRES_AT to an explicit UTC ISO timestamp for the test window. The Blueprint generates SPEECH_GATEWAY_CREDENTIAL_SECRET for the service.
5. Wait for GitHub Actions checks and both Render deploys to pass. Render auto-deploys this Blueprint only after CI checks pass.
6. Copy the assigned HTTPS origins into apps/captions/.env.staging.local using [apps/captions/.env.staging.example](../../apps/captions/.env.staging.example):

   ~~~dotenv
   WXT_GATEWAY_BASE_URL=https://<gateway>.onrender.com
   WXT_DEMO_MEDIA_ORIGIN=https://<demo>.onrender.com
   WXT_SPEECH_PROVIDER=fake
   ~~~

7. Create the staging packages:

   ~~~sh
   pnpm build:staging
   pnpm package:staging
   ~~~

   Extract the extension ZIPs and load each extracted directory as unpacked in Chrome. Both hosted Captions builds (staging and judge) use the same stable extension ID configured in the gateway allowlist.

## Staging limits

- The fake provider emits sample captions and does not recognize speech. The extension sends captured audio to the staging gateway, where the fake provider does not forward it to an ASR service. The panel labels this mode as sample captions.
- Free Render web services can sleep after 15 minutes without inbound traffic, then take about a minute to wake. Render may restart free instances, and gateway grant quota counters are in memory. Treat staging as a test environment, pre-warm it before a live session and expect the test grant's consumed quota to reset after a restart. [Render documents these free-service limits](https://render.com/docs/free).
- The extension and demo use the gateway and demo HTTPS origins assigned by Render. Public WebSocket traffic must use WSS; Render supports inbound WebSockets and recommends WSS on the public internet. [Render WebSocket docs](https://render.com/docs/websocket).
- The repository does not provision the Render account or store the access grant. Render's GitHub connection is owner-authorized; environment secrets are entered in the Render Dashboard.

## Move from staging to live recognition

Before judges use the service, change the gateway deployment configuration to SPEECH_PROVIDER=deepgram, set SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER=false, and add DEEPGRAM_API_KEY as a Render secret. Build Captions with pnpm build:judge and package with pnpm package:judge; judge mode rejects fake-provider configuration and still uses the same fixed extension ID. Use a licensed, spoken demo recording and verify the provider's data-handling terms before sharing the access code.

The fake staging endpoint is not a substitute for a Deepgram live-path check. The release test plan lists the required staging and live-recognition gates in [docs/testing/release-validation-plan.md](../testing/release-validation-plan.md).
