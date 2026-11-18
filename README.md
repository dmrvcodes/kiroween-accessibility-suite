# Kiroween Accessibility Suite

Skeleton Crew submission with two independently installable browser extensions built on a shared TypeScript foundation:

- **Reader** converts a web lesson into a focused, configurable reading and text-to-speech experience.
- **Captions** captures user-selected tab audio, displays live captions, and stores a searchable transcript with source timestamps.

The repository is intentionally scaffolded around Kiro feature specs. Product behavior lives in `.kiro/specs/`; persistent project guidance lives in `.kiro/steering/`.

## Prerequisites

- Node.js 22+
- pnpm 12+
- Kiro IDE

## Start here

```bash
pnpm install
pnpm typecheck
```

Open this repository root in Kiro. Read `.kiro/specs/shared-foundation/tasks.md`, then ask Kiro to implement the first unchecked task and validate it against the linked requirements.

## Workspace layout

```text
apps/
  reader/             Reader browser extension
  captions/           Captions browser extension
  speech-gateway/     Authenticated streaming speech proxy
  demo/               Controlled public demo lesson
packages/
  core/               Documents, transcript events, search, bookmarks, import/export
  browser/            Browser messaging, storage, capture and navigation ports
  ui/                 Shared accessible UI primitives and tokens
.kiro/
  steering/           Persistent product and engineering context
  specs/              Requirements, designs and implementation tasks
```

Reader and Captions remain separate applications and packages. They may share packages under `packages/`, but one application must not import implementation code from the other.

## Useful commands

```bash
pnpm typecheck       # Type-check every workspace that exposes the script
pnpm test            # Run unit and property-based tests
pnpm test:e2e        # Run browser scenarios after extension scaffolding exists
pnpm build           # Build all applications and libraries
```

## Submission constraints

- Keep `.kiro/` committed at the repository root.
- Keep `apps/reader/` and `apps/captions/` as separate application folders.
- Add an OSI-approved license before publishing the GitHub repository.
- Record material Kiro-assisted decisions and discovered counterexamples in the relevant spec.
