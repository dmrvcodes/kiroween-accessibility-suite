# Reader

Independently installable browser extension for focused reading, configurable presentation and paragraph-level text-to-speech.

Implementation is driven by `.kiro/specs/reader/`. Do not add Captions-specific behavior to this application.

## Current state (tasks 1–3)

- **Toolbar button.** Choosing **Open Reader** extracts the current tab, then opens the extension-owned Reader page (`reader.html`) in a new, active tab next to it.
- **Extraction (Task 3).** The service worker injects `extract.js` (`entrypoints/extract.ts`) into the clicked tab's main frame with `scripting.executeScript`. There is no persistent content script and no host permission. In the page's isolated world the script:
  1. copies the current selection with `Range.cloneContents()` into a separate inert document, when the selection has text;
  2. runs Mozilla Readability on `document.cloneNode(true)` for the article;
  3. sanitizes each candidate with DOMPurify and an explicit allowlist (`src/extraction/sanitize-content.ts`): semantic text elements only, `href` as the only attribute, http(s) or relative links only; scripts, styles, event handlers, iframes, objects, SVG, MathML, templates, form controls and hidden content are removed;
  4. maps the sanitized content to plain-text blocks (`src/extraction/map-readable-content.ts`): headings with level 1–6, paragraphs, list items, quotations, and http(s) source links as data.

  The live page and the selection are never changed. **No HTML leaves the page**: the service worker receives plain text and link data, validates it with Zod (`src/protocol/extraction-payload.ts`), builds shared documents with `createDocument` (block IDs `<documentId>:<n>` in source order, source type `web-page`), and the Reader page validates them again with the core document schema. Reader renders block text as text, never as HTML.
- **Selection or article.** When the user selected text and an article was also found, the Reader page asks "Use selection" or "Use whole article". With only one candidate it opens that document directly.
- **Typed failures with guidance** in the alert region: unsupported page (browser pages, extension stores, `file:` pages, the PDF viewer and other non-HTML or non-http(s) pages), injection refused, no readable content, content too large (more than 5,000 blocks, 20,000 characters in one block or 1,000,000 characters in total), sanitization failed, extraction failed or timed out (15 s) and an invalid payload. No empty document is ever created.
- **Typed open handshake.** The service worker keeps a one-shot open request (with the extraction outcome) in memory and puts only its random ID in the page URL. The page sends `reader.ready`, and the service worker answers once with `reader.open` (protocol version 1, request ID, source tab ID, content) or `reader.open-failed`. Both sides validate every message with Zod (`src/protocol/runtime-messages.ts`) and accept messages only from Reader's own pages.
- **Reader page.** One `main` landmark, the page title "<document title> – Reader", the focused heading "Reader: <document title>", a polite status region (for the demo article: "Opened a document from the page's article with 21 blocks.") and a minimal plain-text rendering of the blocks with their source links. The full reading surface is Task 4.

Known limitations:

- Reloading the Reader tab shows "opening request is no longer available", because each request is delivered once and is not persisted. Open Reader again from the toolbar.
- Readability removes `<footer>` elements, so a quotation's attribution written in a `<footer>` (as in the demo article) is dropped; the quoted text is kept.
- Only the top frame is read; content inside iframes is not extracted.
- Tables become one paragraph per row with cells separated by " | ". Images, figures without captions and media are not represented. A block keeps at most 100 source links.
- Not yet verified in a real browser: loading the build and running extraction on the demo article in Chrome/Edge is part of Task 9.

## Privacy

Extraction, sanitization and mapping run locally in the browser (R-10). Page content goes only from the clicked tab to Reader's own service worker and page. Nothing is sent over the network, and diagnostics log only error names and typed codes, never page content.

## Permissions

The manifest requests only the permissions implemented behavior uses:

| Permission | Added by | Why |
|------------|----------|-----|
| `activeTab` | Task 3 | Choosing the toolbar button grants temporary access to that one tab, so Reader reads a page only after the user asks and needs no host permissions. |
| `scripting` | Task 3 | Injects the extraction script (`extract.js`) into that tab with `scripting.executeScript` under the activeTab grant. |
| `storage` | Task 4 or 7, only if used | Only if preferences use `chrome.storage`. Documents, bookmarks and preferences kept in IndexedDB need no permission. |

## Run locally

From the repository root:

```sh
pnpm install
pnpm --filter @accessibility/reader build
```

Load `apps/reader/.output/chrome-mv3` with **Load unpacked** on `chrome://extensions` (Developer mode), then open the demo article (`pnpm dev:demo`, then `http://127.0.0.1:5173/article.html`) and choose the Reader toolbar button.
