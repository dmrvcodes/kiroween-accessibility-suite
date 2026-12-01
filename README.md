# Kiroween Accessibility Suite

Skeleton Crew submission: two independently installable browser extensions built on one shared TypeScript foundation.

- **Captions** captures user-selected tab audio, displays live captions, keeps a searchable local transcript, and lets users recover missed moments.
- **Reader** extracts web lessons into a focused reading surface with navigation, local bookmarks and text-to-speech.
- A Captions export opens in Reader at the chosen transcript position, connecting the two applications through the shared accessible-document format.

The supported MVP target is desktop Chrome 116+. Edge is intended but still requires manual verification. Mobile browsers, Safari and Firefox are out of scope. Product requirements, designs and task history live in `.kiro/specs/`; project guidance lives in `.kiro/steering/`.

## Current implementation status

The local main branch contains the Reader and Captions flows, the authenticated gateway, the controlled demo and the cross-app transfer. Automated browser evidence currently uses the deterministic fake provider. The Deepgram adapter exists, but a live provider session and the judge deployment have not yet been verified. Do not describe the fake provider as speech recognition.

See the latest recorded test limitations in [the verification report](docs/verification/2026-11-24-task14.md) and the remaining work in `.kiro/specs/captions/tasks.md` and `.kiro/specs/reader/tasks.md`.

## CI and staging deployment

GitHub Actions runs typecheck, unit/property tests, workspace builds and the branded Chrome acceptance scenario. The Render Blueprint deploys the static demo and a production-mode gateway using the fake provider only after CI checks pass. Use it to validate HTTPS/WSS and the extension flow; it is not the live speech-recognition environment. See the [Render setup](docs/deployment/render.md) and [release validation plan](docs/testing/release-validation-plan.md).

The staging access code was rotated on 2026-12-01. The gateway returned a healthy fake-provider response and the existing staging extension artifact passed its public configuration checks. The full clean-profile hosted smoke is still pending extension load; no credential exchange or WSS connection was made during rotation. See the [hosted staging verification record](docs/verification/2026-12-01-hosted-staging-smoke.md).

## Prerequisites

- Node.js 22+
- pnpm 12+
- Kiro IDE for spec-driven project work

## Local development

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

For interactive development, use separate terminals: follow [the gateway's local setup](apps/speech-gateway/README.md#run-locally) to create a temporary access-code hash and start the fake-provider gateway, then run `pnpm dev:demo` and the extension's `dev` script. The gateway returns scripted sample captions and does not recognize speech. Without a local access grant the Captions panel cannot unlock. Load the extensions unpacked in Chrome and use the controlled demo at `http://127.0.0.1:5173/`.

Useful root commands:

```sh
pnpm test:e2e
pnpm build
pnpm build:staging
pnpm package:staging
```

## Judge build preparation

The judge build is intentionally separate from the local build. It requires HTTPS origins and live Deepgram configuration, embeds only public URLs, and rejects the fake provider. Keep provider keys, access-code hashes and credential-signing secrets in the gateway host's secret manager.

1. Deploy the static demo and the speech gateway using the [Render setup](docs/deployment/render.md). Keep both available for judging; the gateway must use HTTPS/WSS.
2. Copy `apps/captions/.env.judge.example` to `apps/captions/.env.judge.local` and put the deployed gateway and demo **origins only** in it.
3. Configure the gateway with the stable Captions extension ID documented in [judge deployment](docs/judging/deployment.md), a limited demo grant, and Deepgram secrets.
4. Build and package:

```sh
pnpm build:judge
pnpm package:judge
```

5. Extract both extension ZIPs, load each extracted directory as an unpacked extension in a clean Chrome profile, and follow the judge scenario in [the deployment guide](docs/judging/deployment.md).

The repository does not contain host credentials or a Deepgram key. A successful judge build proves only that the release is configured; live speech and remote availability still require a real end-to-end run.

## Workspace layout

```text
apps/
  reader/             independently installable Reader extension
  captions/           independently installable Captions extension
  speech-gateway/     authenticated streaming speech proxy
  demo/               controlled article and HTML5 video
packages/
  core/               documents, transcript events, search, bookmarks, import/export
  browser/            browser messaging and isolated persistence
  ui/                 shared accessible UI primitives and tokens
.kiro/
  steering/           persistent product and engineering guidance
  specs/              requirements, designs and implementation tasks
```

Reader and Captions do not import implementation code from each other. Shared behavior belongs in packages only when it has an application-independent contract.

## Kiro usage

The project is organized around Kiro specs and steering. The submission write-up must describe only the Kiro surfaces and workflows actually used, including which tasks were implemented with specs, how steering shaped work, and any hooks, MCP servers, powers or agents genuinely used. Do not claim a capability just because a configuration exists.

## Hackathon and privacy

- Keep `.kiro/` committed at the repository root.
- Keep `apps/reader/` and `apps/captions/` as separate application folders.
- The committed demo tone is not speech. User-recorded narration must have an explicit redistribution license before it is committed or hosted.
- Captured audio is sent to the configured provider only after user action and disclosure; raw audio is not saved by this project.
- The judge gateway is a hackathon service. Keep access grants bounded and available only through the judging period.
