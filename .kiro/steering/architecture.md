# Architecture

## Repository boundaries

Use pnpm workspaces and TypeScript throughout.

```text
apps/reader             independently installable WXT extension
apps/captions           independently installable WXT extension
apps/speech-gateway     Fastify/WebSocket service for speech provider access
apps/demo               controlled article and HTML5 video
packages/core           framework-free domain model and use cases
packages/browser        browser adapters and messaging contracts
packages/ui             accessible React primitives and design tokens
```

Reader and Captions must not import implementation code from each other. Shared behavior must earn its place in a package by having a stable, application-independent contract.

## Dependency direction

```text
apps -> packages/ui, packages/browser, packages/core
packages/ui -> packages/core only when domain types are required
packages/browser -> packages/core
packages/core -> no browser, React, storage or provider dependencies
speech-gateway -> provider SDK behind a local adapter
```

Prevent circular dependencies. Pass external behavior through small typed ports. Use composition and plain functions by default. Use a class when it owns a lifecycle or state machine that benefits from encapsulation.

## Shared document model

The shared foundation represents accessible material as an immutable `AccessibleDocument` containing ordered `DocumentBlock` values. Every block has:

- a stable identifier;
- semantic kind;
- plain text content;
- a source URL and source type;
- an optional media time range.

Bookmarks refer to `documentId` and `blockId`. Updates must preserve identifiers for unchanged finalized content.

Validate all imported JSON and every message crossing an extension or network boundary. Keep validation schemas next to the contract they validate.

## Reader runtime

- A content script extracts a clone of the current document or selected range.
- Mozilla Readability identifies article content.
- DOMPurify sanitizes all HTML before rendering.
- A mapper converts sanitized content into the shared document model.
- Reader displays the document in an extension-owned page.
- A speech adapter wraps the Web Speech API and exposes explicit play, pause, resume, stop and seek-to-block operations.
- IndexedDB persists documents, preferences and bookmarks.

Never render unsanitized page HTML in an extension page.

## Captions runtime

- A toolbar action begins capture after an explicit user gesture.
- The service worker obtains a tab media stream ID.
- A single offscreen document owns the capture stream, audio processing and WebSocket connection.
- Captured audio is also connected to the output destination so the user continues to hear it.
- The speech gateway authenticates the session, enforces quotas and proxies audio to the configured provider.
- The side panel receives normalized transcript events and renders live and finalized text.
- A content script reads and changes `HTMLMediaElement.currentTime` only for the verified demo adapter.

The side panel is a view. Closing it must not silently lose or duplicate the capture lifecycle. The offscreen document and service worker own that lifecycle.

## Transcript event model

Normalize provider messages before they enter the domain layer:

```ts
type TranscriptEvent =
  | { type: "interim"; sessionId: string; segmentId: string; revision: number; text: string; range: TimeRange }
  | { type: "final"; sessionId: string; segmentId: string; revision: number; text: string; range: TimeRange }
  | { type: "gap"; sessionId: string; range: TimeRange; reason: string };
```

Event reduction must be deterministic. Ignore duplicate final events and revisions older than the accepted revision. Mark unavailable audio ranges as gaps instead of silently omitting them.

## Media time mapping

ASR time is relative to captured audio. Media time can pause, seek or change rate. Represent the mapping as contiguous epochs containing capture start, media start and playback rate. Start a new epoch after seek or rate change. Enable source navigation only when a timestamp can be mapped with confidence.

## Gateway security

- Keep speech-provider credentials on the server.
- Exchange a limited demo access code for a short-lived session credential.
- Validate origins, frame sizes, supported encodings and session state.
- Limit concurrent streams and total audio duration per grant.
- Never write raw audio to logs.
- Treat transcript content as user data and avoid server persistence in the MVP.
- Stop the upstream stream when the client disconnects or its grant expires.

## Error handling

Use typed errors at domain and adapter boundaries. Convert them to user-facing states once, near the UI. Preserve the cause for local diagnostics without exposing credentials or raw audio.

Expected states include unsupported page, no readable content, unavailable local voice, capture denied, unsupported tab, gateway rejected, provider unavailable, reconnecting, transcript gap and quota exhausted.
