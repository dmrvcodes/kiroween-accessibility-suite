# Skeleton: one foundation, two apps

Reader and Captions are separate WXT extensions. They share no implementation code with each other; everything they have in common lives in three workspace packages with typed, validated contracts. Data moves from Captions to Reader only through an exported file in the shared transfer format.

```mermaid
flowchart LR
  subgraph foundation["Shared foundation: packages/"]
    core["core<br/>documents, transfer bundle,<br/>search, bookmarks, preferences,<br/>speech protocol"]
    browser["browser<br/>per-app IndexedDB storage"]
    ui["ui<br/>tokens and React primitives"]
  end
  browser --> core
  ui --> core
  captions["Captions extension<br/>apps/captions"]
  reader["Reader extension<br/>apps/reader"]
  gateway["Speech gateway<br/>apps/speech-gateway"]
  provider["Speech provider<br/>Deepgram"]
  demo["Demo lesson<br/>apps/demo"]
  captions --> core
  captions --> browser
  captions --> ui
  reader --> core
  reader --> browser
  reader --> ui
  gateway --> core
  captions -->|"WSS: audio frames, transcript events"| gateway
  gateway -->|"audio"| provider
  captions -.->|"exported .kiro.json bundle"| reader
  captions -.->|"video time, demo page only"| demo
```

Solid arrows are package dependencies or network traffic; dotted arrows are user-triggered data flows. `packages/core` has no browser, React, storage or provider dependency.

## Shared contracts

### Accessible document (`@accessibility/core`)

- [`packages/core/src/documents/document.ts`](../packages/core/src/documents/document.ts): the immutable `AccessibleDocument` (`schemaVersion: 1`, `id`, `title`, `createdAt`, `updatedAt`, ordered `blocks`) and `DocumentBlock` (`id`, `kind`, `text`, `source`, optional heading `level` and `links`). `SourceReference` holds `sourceUrl`, `sourceType` and optional `startSeconds`/`endSeconds`. Use cases: `createDocument`, `updateDocument` (keeps the IDs of unchanged blocks), `validateDocument`, `copyDocument`, with injected `Clock` and `IdGenerator` ports.
- [`packages/core/src/documents/document.schema.ts`](../packages/core/src/documents/document.schema.ts): the Zod schemas. Block kinds are `heading`, `paragraph`, `list-item`, `quote`, `caption` and `gap`; source types are `web-page`, `media` and `transcript`.
- [`packages/core/src/documents/document.errors.ts`](../packages/core/src/documents/document.errors.ts): `Result` values and typed errors with a safe field path.
- Related domain modules: bookmarks in [`packages/core/src/bookmarks/bookmark.ts`](../packages/core/src/bookmarks/bookmark.ts), the preference profile (`fontScale`, `lineHeight`, `theme`, `reduceMotion`) in [`packages/core/src/preferences/preferences.ts`](../packages/core/src/preferences/preferences.ts), and document search in [`packages/core/src/search/search-document.ts`](../packages/core/src/search/search-document.ts).

### Transfer bundle (`@accessibility/core`)

- [`packages/core/src/transfer/schemas.ts`](../packages/core/src/transfer/schemas.ts): `transferBundleSchema` with `format: "kiroween-accessibility-bundle"`, `schemaVersion: 1`, `exportedAt`, `sourceApp`, `document`, `bookmarks`, optional `preferences` and an optional `resumeTarget` (`{ blockId }`).
- [`packages/core/src/transfer/transfer-bundle.ts`](../packages/core/src/transfer/transfer-bundle.ts): `createTransferBundle`, `serializeTransferBundle`, `deserializeTransferBundle` and `validateTransferBundle`. Exports are rebuilt from an allowlist, so unknown fields such as audio handles cannot leak into a file.
- [`packages/core/src/transfer/types.ts`](../packages/core/src/transfer/types.ts): `TransferBundleV1`, `ResumeTarget` and the re-exported `AppId`.
- [`packages/core/src/apps/apps.ts`](../packages/core/src/apps/apps.ts): the application registry `APP_IDS`, `AppId`, `APP_DISPLAY_NAMES` and `isAppId`.
- Used by Captions to export ([`apps/captions/src/transcript/transcript-export.ts`](../apps/captions/src/transcript/transcript-export.ts)) and by Reader to validate an imported file ([`apps/reader/src/import/bundle-file.ts`](../apps/reader/src/import/bundle-file.ts)).

### Storage (`@accessibility/browser`)

- [`packages/browser/src/storage/application-storage.ts`](../packages/browser/src/storage/application-storage.ts): `createApplicationStorage(name)` returns one app's `documents`, `bookmarks` and `preferences` repositories plus `importBundle` and `getResumeTarget`.
- [`packages/browser/src/storage/database.ts`](../packages/browser/src/storage/database.ts): `applicationDatabaseNames` and `createApplicationDatabase`, the Dexie version-1 schema (`documents`, `bookmarks`, `preferences`, `metadata` tables). Each app gets its own database.
- Repositories: [`dexie-document-repository.ts`](../packages/browser/src/storage/dexie-document-repository.ts), [`dexie-bookmark-repository.ts`](../packages/browser/src/storage/dexie-bookmark-repository.ts) and [`dexie-preference-repository.ts`](../packages/browser/src/storage/dexie-preference-repository.ts). Every method returns a `Result` and validates records again on read.
- [`packages/browser/src/storage/dexie-bundle-importer.ts`](../packages/browser/src/storage/dexie-bundle-importer.ts): `importBundle` validates the whole bundle, then writes the document, bookmarks, optional preferences and the resume target in one transaction.
- [`packages/browser/src/storage/storage.errors.ts`](../packages/browser/src/storage/storage.errors.ts): `PersistenceError` and `StorageQuotaError`.
- Used by Captions in [`apps/captions/entrypoints/background.ts`](../apps/captions/entrypoints/background.ts) (`createApplicationStorage("kiroween-captions")`) and by Reader in [`apps/reader/entrypoints/reader/main.tsx`](../apps/reader/entrypoints/reader/main.tsx) (`createApplicationStorage(applicationDatabaseNames.reader)`).

### UI primitives and tokens (`@accessibility/ui`)

- [`packages/ui/src/tokens/tokens.css`](../packages/ui/src/tokens/tokens.css): relative-unit typography, spacing, focus ring and colour tokens for the `light`, `dark` and `high-contrast` themes, and reduced motion.
- [`packages/ui/src/tokens/preferences-style.ts`](../packages/ui/src/tokens/preferences-style.ts): `preferencesToStyle` maps a core preference profile to CSS custom properties and `data-*` attributes.
- [`packages/ui/src/primitives/messages.tsx`](../packages/ui/src/primitives/messages.tsx): `StatusMessage` (polite live region) and `ErrorMessage` (alert region), both always mounted.
- [`packages/ui/src/primitives/fields.tsx`](../packages/ui/src/primitives/fields.tsx): `CheckboxField`, `NumberField`, `TextField` and `SelectField`, native controls with label, description and linked error.
- [`packages/ui/src/primitives/primitives.css`](../packages/ui/src/primitives/primitives.css): styles for the primitives.

### Speech protocol (`@accessibility/core/speech-protocol`)

Shared by the Captions extension and the speech gateway, in [`packages/core/src/speech-protocol/`](../packages/core/src/speech-protocol/index.ts):

- [`common.ts`](../packages/core/src/speech-protocol/common.ts): `PROTOCOL_VERSION`, `TimeRange`, the `TranscriptEvent` union and gap reasons.
- [`gateway-messages.ts`](../packages/core/src/speech-protocol/gateway-messages.ts): client and server WebSocket messages (`stream.configure`, `audio.frame` headers, `stream.end` codes).
- [`credential-exchange.ts`](../packages/core/src/speech-protocol/credential-exchange.ts): access-code exchange request, response and error codes.
- [`gateway-paths.ts`](../packages/core/src/speech-protocol/gateway-paths.ts): `CREDENTIAL_EXCHANGE_PATH` (`/v1/session-credentials`) and `GATEWAY_STREAM_PATH` (`/stream`).
- [`pcm16.ts`](../packages/core/src/speech-protocol/pcm16.ts) and [`sequence-guard.ts`](../packages/core/src/speech-protocol/sequence-guard.ts): the audio format and sequence-number checks.

## Adding a third app

Apps are named in one place, the registry in [`packages/core/src/apps/apps.ts`](../packages/core/src/apps/apps.ts). Line numbers are as of branch `reader-ui-skeleton`.

1. **Register the app.** Add its ID to `APP_IDS` (line 8) and its display name to `APP_DISPLAY_NAMES` (lines 13–16; the compiler asks for it because the object is a `Record<AppId, string>`).
2. **Give the app its scripts.** Create `apps/<name>` with a `typecheck` script (root `pnpm typecheck` runs without `--if-present`). For release builds add `build:staging`, `build:judge`, `zip:staging` and `zip:judge`; the root release scripts run them in every `apps/*` package that has them.
3. **Only if the app uses the speech gateway.** Give it a stable extension ID and add that ID to `SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS` in [`render.yaml`](../render.yaml); the gateway refuses other extension origins in production.

Everything else follows from the registry:

- `AppId` is `(typeof APP_IDS)[number]` (apps.ts line 10) and is re-exported by [`packages/core/src/transfer/types.ts`](../packages/core/src/transfer/types.ts) (line 19), so `TransferBundleV1.sourceApp` includes the new ID.
- The bundle schema validates `sourceApp: z.enum(APP_IDS)` in [`packages/core/src/transfer/schemas.ts`](../packages/core/src/transfer/schemas.ts) (line 18), so the new app's exports import into Reader.
- [`packages/browser/src/storage/database.ts`](../packages/browser/src/storage/database.ts) maps every ID to `kiroween-<id>` (`applicationDatabaseNames`, lines 16–19). The allowlist and the error text of `createApplicationDatabase` (lines 71–73) are built from the same list, and the storage contract tests in `repositories.contract.test.ts` run once per entry.
- Reader's import messages ("Imported from …") use `APP_DISPLAY_NAMES` ([`apps/reader/src/reader/reader-app.tsx`](../apps/reader/src/reader/reader-app.tsx)).
- [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) already includes `apps/*`; root `build`, `test` and `typecheck` use `pnpm -r`.

[`packages/core/src/apps/apps.test.ts`](../packages/core/src/apps/apps.test.ts) checks at compile time that the schema's `sourceApp`, `TransferBundleV1["sourceApp"]` and the display-name keys all equal `AppId`, and checks at run time that every registered ID is accepted and any other value is rejected. [`packages/browser/src/storage/database.test.ts`](../packages/browser/src/storage/database.test.ts) checks that the database names cover exactly `APP_IDS`.

The app then uses `createApplicationStorage(applicationDatabaseNames.<id>)` for its own database, the core document and bundle functions for data, and `@accessibility/ui` for its controls.
