# Reader

Independently installable browser extension for focused reading, configurable presentation and paragraph-level text-to-speech.

Implementation is driven by `.kiro/specs/reader/`. Do not add Captions-specific behavior to this application.

## Features

All of the following are implemented (Reader spec Tasks 1–8). Tasks 9 (browser and accessibility checks) and 10 (judging package) are in progress; see [Verification](#verification).

- **Toolbar button.** Choosing **Open Reader** extracts the current tab, then opens the extension-owned Reader page (`reader.html`) in a new, active tab next to it.
- **Extraction.** The service worker injects `extract.js` (`entrypoints/extract.ts`) into the clicked tab's main frame with `scripting.executeScript`. There is no persistent content script and no host permission. In the page's isolated world the script:
  1. copies the current selection with `Range.cloneContents()` into a separate inert document, when the selection has text;
  2. runs Mozilla Readability on `document.cloneNode(true)` for the article;
  3. sanitizes each candidate with DOMPurify and an explicit allowlist (`src/extraction/sanitize-content.ts`): semantic text elements only, `href` as the only attribute, http(s) or relative links only; scripts, styles, event handlers, iframes, objects, SVG, MathML, templates, form controls and hidden content are removed;
  4. maps the sanitized content to plain-text blocks (`src/extraction/map-readable-content.ts`): headings with level 1–6, paragraphs, list items, quotations, and http(s) source links as data.

  The live page and the selection are never changed. **No HTML leaves the page**: the service worker receives plain text and link data, validates it with Zod (`src/protocol/extraction-payload.ts`), builds shared documents with `createDocument` (block IDs `<documentId>:<n>` in source order, source type `web-page`), and the Reader page validates them again with the core document schema. Reader renders block text as text, never as HTML.
- **Selection or article.** When the user selected text and an article was also found, the Reader page asks "Use selection" or "Use whole article". With only one candidate it opens that document directly.
- **Typed failures with guidance** in the alert region: unsupported page (browser pages, extension stores, `file:` pages, the PDF viewer and other non-HTML or non-http(s) pages), injection refused, no readable content, content too large (more than 5,000 blocks, 20,000 characters in one block or 1,000,000 characters in total), sanitization failed, extraction failed or timed out (15 s) and an invalid payload. No empty document is ever created.
- **Typed open handshake.** The service worker keeps a one-shot open request (with the extraction outcome) in memory and puts only its random ID in the page URL. The page sends `reader.ready`, and the service worker answers once with `reader.open` (protocol version 1, request ID, source tab ID, content) or `reader.open-failed`. Both sides validate every message with Zod (`src/protocol/runtime-messages.ts`) and accept messages only from Reader's own pages.
- **Reading surface.** A skip link, a header with the focused `h1` "Reader: <document title>" (page title "<document title> – Reader"), the polite status region, the alert region and a **Reading preferences** disclosure, then one `main` landmark with the document and a **Source information** section (source address links, source type, whether it came from the selection or the whole article, and the extraction date). Headings keep their hierarchy below the page `h1`: a leading level-1 heading that repeats the title *is* the `h1`; other headings keep their level, shifted down one level only when the document has another level-1 heading. Consecutive list items form one list. Quotations are `blockquote`. Caption and gap blocks show their source time as text ("Recording time 0:03 to 1:05" or "Video time 0:03 to 1:05", with `<time>` elements), and gaps are labelled "Missing content". Block text is always rendered as text. Every block element has the stable ID `block-<escaped block ID>` and `data-block-id`.
- **Layout (2026-12-04).** An app bar with the Reader mark, the page heading (the document title, with "Reader" as a small label above it), **Save document**, **Import Captions transcript** and **Saved documents**, a status strip (the polite status and alert regions) and the **Reading preferences** disclosure. With a document open, the page then shows, in DOM and visual order, the **Resume point** (after an import), the **Read aloud** player (speech buttons, **Previous block**/**Next block**, state, speed and voice), the document as a card at the chosen line length, and a tools column with **Table of contents**, **Search this document** and **Bookmarks**, which sits beside the document from 64em wide and below it otherwise. The styles are the shared `@accessibility/ui` tokens, buttons, cards, callouts and disclosure used by the Captions panel; nothing is positioned over the text.
- **Preferences.** Text size (80–300%), line spacing (1–3), maximum line length (30–90 characters, default 70), theme (light, dark, high contrast) and reduce motion. Changes apply immediately, focus stays on the control, and an invalid number keeps the previous setting and shows an error linked to the field. The shared profile is saved in Reader's IndexedDB database (`kiroween-reader`) through the shared preference repository; the Reader-only line length is saved in the Reader page's `localStorage`. Both are restored when Reader opens; an unreadable saved value falls back to its default with a message.
- **Navigation and search.** **Previous block** and **Next block**, a **Table of contents** of the document's headings and **Search this document** (results in document order with highlighted matches; the result count is announced in the status region). Each moves the reading position and focus to the chosen block. The active block has `aria-current="true"` and a visible marker that does not rely on colour.
- **Read aloud.** A **Read aloud** section with **Play**, **Pause**, **Resume** and **Stop** (always present, unavailable ones marked `aria-disabled` and explained on activation), **Reading speed** (0.5×–2×) and **Voice**. Speech starts only when the user presses Play, at the current block or the first block, and continues block by block to the end of the document. **Previous block**/**Next block**, the table of contents and search results move the shared reading position; while speaking, speech restarts there. The spoken block is the active block (`aria-current="true"`, the same visible marker) and scrolls into view (instantly when motion is reduced); focus never moves. Play, Pause, Resume, Stop, speed and voice changes, voice fallback and the end of the document are announced in the status region; advancing to the next block is not. Speech errors appear in the alert region. Caption blocks are read like article blocks; gap blocks are read as "Missing content from 0:04 to 0:09." Long blocks are split at sentence ends into utterances of at most 200 characters. Speech is cancelled when the document changes, on `pagehide` (closing or reloading the tab) and when Reader unmounts; it keeps playing in a background tab. Speed and voice are saved in the Reader page's `localStorage` (`kiroween-reader.speech`).
- **Saved documents and bookmarks.** After extraction, **Save document** stores the document in Reader's IndexedDB database (`kiroween-reader`) and changes the tab address to `reader.html?document=<id>`, so reloading the tab or restarting the browser reopens it. Each extraction is a new document; saving never merges it with an earlier save of the same page. **Saved documents** (also shown when `reader.html` is opened directly) lists title, source host, save time and block count, most recently saved first, with **Open** and **Delete**. Delete asks for confirmation in place and also deletes the document's bookmarks. **Bookmark current block** bookmarks the active block of a saved document with an optional label (up to 200 characters); the bookmark list opens a bookmark (focus moves to its block) or reports that its source block is unavailable, and deletes bookmarks. Storage failures, including a full browser storage, are shown in the alert region with guidance; a failed save keeps the document open.
- **Captions transcript import.** **Import Captions transcript** (in the header of every view, including Saved documents) opens a native file picker for `.json` files. Files over 5 MB (`MAX_IMPORT_FILE_BYTES` in `src/import/bundle-file.ts`) are refused before they are read. The file is read as UTF-8, parsed and fully validated with the shared transfer format before anything is written; then the document, its bookmarks and its resume point are stored in one IndexedDB transaction and the document opens (its heading gets focus, the address becomes `?document=<id>`). The bundle's preference profile is **not** applied: the Reader user's own settings are kept. If a document with the same ID is already saved, Reader asks **Replace saved copy** or **Cancel import**; replacing keeps block IDs and removes only bookmarks whose block is not in the new version (the count is announced). Rejected files (too large, not JSON, made by a newer version, invalid or damaged content, a bookmark ID used by another saved document, storage failure) are explained in the alert region, which names at most the location of the problem, never file content; nothing is written. Captions blocks are shown in chronological order: a Captions document whose blocks all use one time base is sorted by start and end time (stable), and one that mixes recording and video times keeps the exported order, which Captions writes by capture time. A transcript's resume point is offered as **Continue from 0:12: <caption start>** in a **Resume point** section; Reader does not move to it by itself. Activating it moves the reading position and focus to that caption and announces its time range; Play then reads from there. The offer is still there after a reload.

Known limitations:

- The shared document model has no ordered/unordered list flag, so numbered source lists are shown as bulleted lists.

- Reloading the Reader tab of an unsaved document shows "opening request is no longer available", because each open request is delivered once and is not persisted. Save the document first, or open Reader again from the toolbar.
- A saved document is a snapshot: saving does not update it when the source page changes, and a saved document opened later does not record whether it came from a selection or the whole article.
- Readability removes `<footer>` elements, so a quotation's attribution written in a `<footer>` (as in the demo article) is dropped; the quoted text is kept.
- Only the top frame is read; content inside iframes is not extracted.
- Tables become one paragraph per row with cells separated by " | ". Images, figures without captions and media are not represented. A block keeps at most 100 source links.
- Pause is implemented as cancel plus restart, because `speechSynthesis.pause()` is unreliable in Chrome. Resume starts again at the beginning of the current sentence group (at most 200 characters), not mid-word.
- Speech uses English (`en`) as the document language; the shared model has no language field yet.
- An imported transcript replaces a saved copy only as a whole; there is no merge, and importing it as a second copy is not offered (its block IDs must stay stable for the resume point and bookmarks).
- Speech output was not listened to in the automated browser run, and Edge, VoiceOver and NVDA are not verified (see Verification).

## Verification

**Status (2026-12-03):** Reader Tasks 9 and 10 are in progress. The latest recorded browser run that covers Reader is the automated run of 2026-11-24 below; CI runs the same acceptance scenario on pushes and pull requests to `main`. The hosted staging smoke of 2026-12-02 covered Captions only. Not yet done: the VoiceOver and NVDA checklists, Edge, Windows, Chrome's real zoom setting, listening to the speech output, installing the packaged ZIP (`pnpm --filter @accessibility/reader zip:judge`) in a clean profile, and testing with learners who have low vision.

Visual redesign on 2026-12-04 (Reader Task 10.a): Google Chrome 159.0.8154.59 on macOS, fresh temporary profile, local demo article and the Captions golden export only. axe-core in the real browser found 0 violations in 13 views (light, dark and high contrast, preferences open, search results, saved documents empty and listed, delete confirmation, imported transcript with the resume point and after Continue), and emulated 200 %/400 % zoom showed no horizontal scrolling for the article, library and imported transcript. Screenshots and raw results: [docs/verification/2026-12-04-reader-redesign/](../../docs/verification/2026-12-04-reader-redesign/README.md). The local acceptance scenario (`playwright test` in `e2e`) passed again after the redesign, with axe 0 violations in its Reader views.

Automated browser run on 2026-11-24 in Google Chrome 158.0.8127.37 (macOS, fresh temporary profile), driven over CDP: `pnpm build && pnpm test:e2e`. Method, caveats and results: [docs/verification/2026-11-24-task14.md](../../docs/verification/2026-11-24-task14.md); raw evidence in [docs/verification/2026-11-24-e2e/](../../docs/verification/2026-11-24-e2e/).

| Check | Result |
|-------|--------|
| Toolbar action on the demo article | Pass with CDP `Extensions.triggerAction` (not a physical click): 21 blocks, no "Sponsored" sidebar text, no `javascript:` links, no iframes, focus on the `h1`. |
| Preferences, save, reload | Pass: text size 150 % applied (24 px), **Save document** → `?document=`, still 150 % after reload. |
| Browser restart | Pass: text size and bookmark kept after a restart on the same profile. |
| Bookmark | Pass: **Next block**, then **Bookmark current block** → 1 bookmark. |
| Captions import | Pass: the file downloaded by Captions, given to the file input with Playwright (native picker not opened), 11 blocks with the exported IDs and order and their times. |
| Resume point | Pass: **Continue from 0:02 …** moves focus to the caption selected in Captions. |
| Read aloud | Play → "Reading block 2 of 11." and `speechSynthesis.speaking`; Stop → "Stopped at block 2 of 11." Audio not checked. |
| Keyboard only | Pass on the Reader page (Tab/Shift+Tab, Enter). |
| axe-core (real browser) | 0 violations: library (empty and with documents), imported transcript, resume, article, saved document. |
| 200 % / 400 % zoom (emulated) | No horizontal scrolling: transcript, article, library. |
| VoiceOver, NVDA, Edge | **Not verified.** |

## Privacy

Extraction, sanitization and mapping run locally in the browser (R-10). Text-to-speech uses the browser's Web Speech engine, and Reader picks only on-device voices (`localService`) by itself. Some browsers also offer network voices (for example Chrome's "Google" voices) that send the text being read to an online speech service; Reader lists them as "network voice", never selects one automatically, and warns when the user chooses one. If no on-device voice for the language exists, the user must choose a voice before Play works. Page content goes only from the clicked tab to Reader's own service worker and page. Nothing is sent over the network, and diagnostics log only error names and typed codes, never page content.

## Permissions

The manifest requests only the permissions implemented behavior uses:

| Permission | Why |
|------------|-----|
| `activeTab` | Choosing the toolbar button grants temporary access to that one tab, so Reader reads a page only after the user asks and needs no host permissions. |
| `scripting` | Injects the extraction script (`extract.js`) into that tab with `scripting.executeScript` under the activeTab grant. |
| `storage` (not requested) | Saved documents, bookmarks and preferences use IndexedDB and the page's `localStorage`, which need no permission. |

## Run locally

From the repository root:

```sh
pnpm install
pnpm --filter @accessibility/reader build
```

Load `apps/reader/.output/chrome-mv3` with **Load unpacked** on `chrome://extensions` (Developer mode), then open the demo article (`pnpm dev:demo`, then `http://127.0.0.1:5173/article.html`) and choose the Reader toolbar button.
