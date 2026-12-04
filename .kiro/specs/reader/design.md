# Reader Design

## Runtime components

```text
toolbar action
    -> service worker
        -> content script: clone/extract current page or selection
        -> reader tab: render document and own user interaction
            -> shared document/search/transfer operations
            -> Reader IndexedDB repositories
            -> Web Speech adapter
```

Use WXT with Manifest V3. Initial permissions are `activeTab`, `scripting` and `storage`. Request access only through a user action. Do not require broad persistent host permissions for the MVP.

## Suggested source structure

```text
apps/reader/
  entrypoints/
    background.ts
    content.ts
    reader/
      index.html
      main.tsx
  src/
    extraction/
      extract-page.ts
      map-readable-content.ts
      sanitize-content.ts
    speech/
      speech-controller.ts
      web-speech-adapter.ts
      voice-selection.ts
    reader/
      reader-app.tsx
      reading-surface.tsx
      table-of-contents.tsx
      speech-controls.tsx
      preferences-panel.tsx
    storage/
      reader-database.ts
```

## Extraction pipeline

1. The background entrypoint injects or messages the content script after the toolbar action.
2. The content script captures the current selection if present and clones the relevant DOM.
3. For full-page mode, Readability processes the clone. It must never modify the live page.
4. DOMPurify sanitizes extracted HTML using an explicit allowlist.
5. A mapper walks sanitized semantic elements and creates `DocumentBlock` values.
6. The mapper creates stable block IDs from document ID and source order for the initial version. Later edits preserve IDs of unchanged blocks.
7. The background entrypoint transfers the validated document to an extension-owned Reader page.

Keep extraction errors distinct: unsupported browser page, injection denied, empty selection, unreadable article, sanitization failure and mapping failure.

## Reading UI

The Reader page owns the document visually and semantically. Use:

- a skip link;
- header with document title and primary actions;
- one `main` landmark;
- optional navigation landmark for the table of contents;
- semantic heading and list elements;
- a preferences dialog or panel with native labeled controls;
- a status live region for brief operation results.

Render source hyperlinks with safe protocols and an external-source label. Do not recreate form controls or active widgets extracted from the source page.

## Speech controller

Wrap `window.speechSynthesis` behind this state machine:

```text
idle -> speaking -> paused -> speaking
  |        |          |
  +--------+----------+-> idle (stop, end, error, document close)
```

The controller owns at most one utterance. Each utterance carries the block ID in controller state. Browser callbacks dispatch typed events and ignore callbacks belonging to cancelled utterances.

Voice selection is stored as a preference hint using language, name and local-service flag. Resolve the hint against the current voice list on each session. Prefer an exact voice match, then language match, then browser default. Surface fallback in the status region.

Do not couple speech state to keyboard focus. Highlight the active block with an attribute and ensure the visual style remains visible in all themes.

## Persistence

Create Reader repositories using a Reader-specific database name. Save extraction results only after the user confirms Save, unless product testing demonstrates that immediate save is clearer. Preferences persist immediately after validation. Bookmark writes use the shared repository contract.

## Import

Use a file picker that accepts JSON. Read as text with a size limit, validate through the shared transfer module, then atomically persist. Captions blocks render as chronological transcript paragraphs. Preserve source time information in accessible metadata even though Reader does not control the original video.

The user may also choose **Paste Captions transcript** after **Copy for Reader** in Captions. Read the clipboard only from that button gesture, convert its text to a Blob and pass it through the same bounded file parser and import path. A clipboard read failure leaves stored data untouched and offers the downloaded-file route. This adds no cross-extension permission or automatic clipboard access.

Implementation (Task 8): the size limit is 5 MB, checked before reading. Validation errors name only an allowlisted field location. Reader imports with `applyPreferences: false`, so a bundle never overwrites the Reader preference profile. A document ID that is already saved requires an explicit **Replace saved copy**; there is no import-as-copy, because block IDs must stay stable for the resume target and bookmarks. Chronology: a Captions document whose blocks all have ranges in one time base is stable-sorted by start, then end; mixed `transcript`/`media` documents keep the exported (capture) order. Time ranges are visible text inside each block with `<time>` elements, labelled "Recording time" (`transcript`) or "Video time" (`media`). The resume target is persisted by the shared importer as a metadata record and offered as an explicit "Continue from" action; it is not applied on load.

## Security and privacy

- Sanitize all extracted HTML.
- Allow `http:`, `https:` and safe fragment links only.
- Use extension CSP defaults and avoid `dangerouslySetInnerHTML` where possible.
- Keep source content local.
- Avoid storing entire original HTML once blocks are produced.
- Exclude password inputs, hidden form values, scripts and page metadata outside the readable content.

## Testing

- Unit tests for semantic mapping, safe links and voice fallback.
- Property tests for generated semantic block sequences and preference boundaries.
- Browser test against `apps/demo` for extraction and the complete acceptance scenario.
- Manual screen-reader and 400% zoom verification.
