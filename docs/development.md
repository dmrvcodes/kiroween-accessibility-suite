# Development

Setup, commands and release preparation for people working on the repository. Judges can start with the [root README](../README.md).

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

For interactive development, use separate terminals: follow [the gateway's local setup](../apps/speech-gateway/README.md#run-locally) to create a temporary access-code hash and start the fake-provider gateway, then run `pnpm dev:demo` and the extension's `dev` script. The fake provider returns scripted **sample captions** and does not recognize speech. Without a local access grant the Captions panel cannot unlock. Load the extensions unpacked in Chrome and use the controlled demo at `http://127.0.0.1:5173/`.

Useful root commands:

```sh
pnpm test:e2e
pnpm build
pnpm build:staging
pnpm package:staging
```

## Quality gate

Run from the repository root before a commit that changes behavior:

| Command | What it does |
|---------|--------------|
| `pnpm typecheck` | `pnpm -r typecheck`: `tsc --noEmit` in every workspace project. It runs without `--if-present`, so a project without a `typecheck` script fails the gate. Reader and Captions run `wxt prepare` first, so a clean checkout regenerates `.wxt/tsconfig.json`. |
| `pnpm test` | Vitest unit, component and fast-check property tests in every project that has a `test` script. |
| `pnpm build` | Builds every project that has a `build` script. |
| `git diff --check` | Rejects whitespace errors. |
| `pnpm test:e2e` | Playwright acceptance scenario in headed, branded Chrome with both extensions, the fake-provider gateway and the demo. See [the 2026-11-24 verification record](verification/2026-11-24-task14.md) for its method and ports. |

TypeScript project references are not used: packages export `.ts` source, so each project type-checks the shared sources it imports.

## CI and hosted services

GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs typecheck, unit and property tests, workspace builds and the branded Chrome acceptance scenario.

The Render Blueprint ([`render.yaml`](../render.yaml)) defines the static demo and the speech gateway. Since 2026-12-03 the gateway uses the judging profile with the Deepgram provider; before that it ran the fake provider as staging. Render is set to deploy after CI checks pass, but on 2026-12-03 a push did not start a deploy, so confirm the live commit after every push. Details: [Render setup](deployment/render.md), [judge deployment](judging/deployment.md) and the [release validation plan](testing/release-validation-plan.md).

## Judge build preparation

The judge build is separate from the local build. It requires HTTPS origins and the Deepgram provider, embeds only public URLs, and rejects the fake provider. Keep provider keys, access-code hashes and credential-signing secrets in the gateway host's secret manager.

1. Deploy the static demo and the speech gateway using the [Render setup](deployment/render.md). Keep both available for judging; the gateway must use HTTPS/WSS.
2. Copy [`apps/captions/.env.judge.example`](../apps/captions/.env.judge.example) to `apps/captions/.env.judge.local` and put the deployed gateway and demo **origins only** in it.
3. Configure the gateway with the stable Captions extension ID documented in [judge deployment](judging/deployment.md), a limited demo grant, and Deepgram secrets.
4. Build and package:

   ```sh
   pnpm build:judge
   pnpm package:judge
   ```

5. Extract both extension ZIPs, load each extracted directory as an unpacked extension in a clean Chrome profile, and follow the judge scenario in [the deployment guide](judging/deployment.md).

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
  browser/            isolated IndexedDB persistence
  ui/                 shared accessible UI primitives and tokens
e2e/                  Playwright acceptance scenario and soak script
.kiro/
  steering/           persistent product and engineering guidance
  specs/              requirements, designs and implementation tasks
```

Reader and Captions do not import implementation code from each other. Shared behavior belongs in packages only when it has an application-independent contract; see [the skeleton note](skeleton.md).

## Repository and submission rules

- Keep `.kiro/` committed at the repository root.
- Keep `apps/reader/` and `apps/captions/` as separate application folders.
- The committed demo tone is not speech. User-recorded narration must have an explicit redistribution license before it is committed or hosted ([content rights](../apps/demo/CONTENT-RIGHTS.md)).
- Captured audio is sent to the configured provider only after user action and disclosure; raw audio is not saved by this project.
- The judge gateway is a hackathon service. Keep access grants bounded and available only through the judging period.
- Do not describe the fake provider as speech recognition. Its output is "sample captions".
- The submission write-up must describe only the Kiro surfaces and workflows actually used. Do not claim a capability just because a configuration exists. The current write-up is [docs/kiro.md](kiro.md).

## Verification records

- [2026-11-24: automated browser run, soak and axe (Captions Task 14, Reader Task 9)](verification/2026-11-24-task14.md), with raw evidence in [2026-11-24-e2e/](verification/2026-11-24-e2e/), [the soak file](verification/2026-11-24-captions-soak.json) and [the aborted first soak](verification/2026-11-24-captions-soak-run1-aborted.json)
- [2026-12-01: hosted staging retests, access-code rotation and grant diagnosis](verification/2026-12-01-hosted-staging-smoke.md)
- [2026-12-02: hosted staging smoke of the wake-loop build, with the 2026-12-03 fixes](verification/2026-12-02-hosted-staging-smoke.md)
- [2026-12-03: Deepgram recognition through a local gateway, without the browser](verification/2026-12-03-deepgram-local.md)

Remaining work is tracked in [`.kiro/specs/captions/tasks.md`](../.kiro/specs/captions/tasks.md) and [`.kiro/specs/reader/tasks.md`](../.kiro/specs/reader/tasks.md).
