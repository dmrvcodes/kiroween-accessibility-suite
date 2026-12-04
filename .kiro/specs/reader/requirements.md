# Reader Requirements

## Purpose

Reader is an independently installable desktop Chrome/Edge extension that converts a web lesson or selected text into a focused reading view with configurable presentation, structured navigation and paragraph-level text-to-speech.

## User stories

- As a learner with low vision, I want web content to reflow with my preferred text size and contrast so I can read without horizontal scanning.
- As a learner using a screen reader or keyboard, I want predictable headings and controls so I can navigate the material efficiently.
- As a learner with eye fatigue, I want the browser to read one paragraph at a time so I can follow and resume accurately.
- As a Captions user, I want to import a transcript and consume it with Reader's presentation and speech tools.

## Requirements

### R-1: Explicit activation and extraction

WHEN the user invokes Reader on a supported page
THE SYSTEM SHALL extract content from a cloned document without mutating the source page.

WHEN the user has a non-empty text selection
THE SYSTEM SHALL offer to create a document from the selected content.

WHEN no selection is used
THE SYSTEM SHALL attempt article extraction and preserve meaningful headings, paragraphs, lists, quotations and source links.

IF no readable content is found
THEN THE SYSTEM SHALL show a recoverable error with guidance and SHALL NOT create an empty document.

### R-2: Safe content handling

WHEN extracted HTML is converted for display
THE SYSTEM SHALL sanitize it before rendering in an extension-owned page.

THE SYSTEM SHALL block scripts, inline event handlers, unsafe URLs and active embedded content from the source page.

THE SYSTEM SHALL map sanitized content into the shared accessible document model before persistence.

### R-3: Focused reading view

WHEN extraction succeeds
THE SYSTEM SHALL open an extension-owned reading view containing one main landmark, a descriptive page title and a heading hierarchy derived from the document.

WHEN text is enlarged to 400% browser zoom
THE SYSTEM SHALL preserve information and controls without horizontal scrolling for ordinary text.

THE SYSTEM SHALL support configurable font scale, line height, content width and light, dark and high-contrast themes.

### R-4: Structured navigation

WHEN the document contains headings
THE SYSTEM SHALL provide an ordered table of contents linked to those headings.

WHEN the user activates a table-of-contents item
THE SYSTEM SHALL move reading position to the corresponding heading and announce the new context to assistive technology.

WHEN the user moves to the previous or next content block through Reader controls
THE SYSTEM SHALL update the active block without losing the user's chosen presentation preferences.

### R-5: Text-to-speech lifecycle

WHEN the user activates Play on a document block
THE SYSTEM SHALL request speech for that block using the selected available voice and rate.

WHEN speech advances
THE SYSTEM SHALL identify and visually highlight the active block without moving keyboard focus.

WHEN the user activates Pause, Resume, Previous, Next or Stop
THE SYSTEM SHALL update speech deterministically and expose the new state to assistive technology.

WHEN the reading view closes or the document changes
THE SYSTEM SHALL cancel active speech.

IF the selected voice is no longer available
THEN THE SYSTEM SHALL choose a compatible fallback and inform the user.

### R-6: Preferences

WHEN the user changes a supported visual or speech preference
THE SYSTEM SHALL apply it immediately and persist it locally.

WHEN Reader opens again
THE SYSTEM SHALL restore the last valid preference profile.

### R-7: Documents and bookmarks

WHEN extraction succeeds
THE SYSTEM SHALL allow the user to save the document locally.

WHEN the user creates a bookmark
THE SYSTEM SHALL associate it with the active block and preserve it across Reader restarts.

WHEN the user opens a bookmark
THE SYSTEM SHALL navigate to its block or report that the source block is unavailable.

### R-8: Captions bundle import

WHEN the user imports a valid Captions transfer bundle
THE SYSTEM SHALL display caption blocks in chronological order with their time ranges available as source information.

WHEN the user explicitly pastes a Captions bundle copied to the clipboard
THE SYSTEM SHALL apply the same size limit, schema validation, duplicate handling and atomic import as the file path.

WHEN the imported bundle contains a valid resume target
THE SYSTEM SHALL offer to open the corresponding caption block as the initial reading position and preserve its source time range.

WHEN the user selects a caption block for speech
THE SYSTEM SHALL read its finalized text using the same speech controls as article blocks.

IF the bundle is invalid or unsupported
THEN THE SYSTEM SHALL preserve existing local data and present a safe validation error.

### R-9: Keyboard and screen-reader operation

THE SYSTEM SHALL expose every Reader action through keyboard-operable native controls.

THE SYSTEM SHALL maintain visible focus and logical tab order.

THE SYSTEM SHALL announce extraction, saving, import, search and speech state changes without unexpectedly moving focus.

### R-10: Privacy

THE SYSTEM SHALL perform article extraction, sanitization, preferences, bookmarks and text-to-speech locally in the browser for the MVP.

THE SYSTEM SHALL NOT transmit source-page content unless the user initiates an explicit future feature that separately discloses transmission.

## MVP acceptance scenario

Given the controlled demo article, a keyboard-only user can invoke Reader, create a structured document, apply high-contrast large-text preferences, navigate through headings, start and control speech, bookmark a paragraph, close Reader and later restore the document and bookmark.
