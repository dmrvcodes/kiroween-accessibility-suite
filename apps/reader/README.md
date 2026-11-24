# Reader

Independently installable browser extension for focused reading, configurable presentation and paragraph-level text-to-speech.

Implementation is driven by `.kiro/specs/reader/`. Do not add Captions-specific behavior to this application.

## Current state (task 1)

- **Toolbar button.** Choosing **Open Reader** opens the extension-owned Reader page (`reader.html`) in a new, active tab next to the current one.
- **Typed open handshake.** The service worker keeps a one-shot open request in memory and puts only its random ID in the page URL. The page sends `reader.ready`, and the service worker answers once with `reader.open` (protocol version 1, request ID, source tab ID) or `reader.open-failed`. Both sides validate every message with Zod (`src/protocol/runtime-messages.ts`) and accept messages only from Reader's own pages.
- **Reader page.** One `main` landmark, the page title "No document yet – Reader", the heading "Reader: No document yet" (focused on open), a polite status region ("Opened from tab 42.") and an alert region for typed failures with guidance: request no longer available, no reply from the service worker, version mismatch or an invalid reply.
- No page content is read or stored yet. Extraction is Task 3.

Known limitation: reloading the Reader tab shows "opening request is no longer available", because each request is delivered once and is not persisted. Open Reader again from the toolbar.

## Permissions

The manifest requests **no permissions**. Opening a tab with `tabs.create` and messaging between the service worker and Reader's own page do not need any. Permissions are added only by the task whose behavior uses them:

| Permission | Added by | Why |
|------------|----------|-----|
| `activeTab` | Task 3 | Temporary access to the tab the user clicked the toolbar button on, so extraction runs only after that click and without host permissions. |
| `scripting` | Task 3 | Injects the extraction content script into that tab under the activeTab grant. |
| `storage` | Task 4 or 7, only if used | Only if preferences use `chrome.storage`. Documents, bookmarks and preferences kept in IndexedDB need no permission. |

## Run locally

From the repository root:

```sh
pnpm install
pnpm --filter @accessibility/reader build
```

Load `apps/reader/.output/chrome-mv3` with **Load unpacked** on `chrome://extensions` (Developer mode), then choose the Reader toolbar button on any tab.
