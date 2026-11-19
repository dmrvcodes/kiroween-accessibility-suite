# Shared Foundation Requirements

## Purpose

Provide the lean, application-independent foundation used by Reader and Captions. The foundation owns accessible documents, source references, bookmarks, preferences, local persistence, search and portable import/export.

## User stories

- As a learner, I want saved materials to keep their structure and source so I can understand where each passage came from.
- As a learner, I want my accessibility preferences to persist so I do not configure each application repeatedly.
- As a learner, I want to move a transcript from Captions to Reader so I can consume it in the mode that works for me.
- As a learner, I want an exported transcript to retain the segment I was reviewing so I can continue from that position in Reader.
- As a developer, I want deterministic domain behavior so both applications behave consistently.

## Requirements

### SF-1: Versioned accessible documents

WHEN an application creates a document
THE SYSTEM SHALL assign a stable document identifier, schema version, title, timestamps and an ordered collection of blocks.

WHEN a block is finalized and its source content has not changed
THE SYSTEM SHALL preserve its identifier across document updates.

WHEN a block originates from media
THE SYSTEM SHALL store its source URL and optional start and end time in seconds.

### SF-2: Boundary validation

WHEN data enters the domain from JSON, extension messaging, IndexedDB or a network response
THE SYSTEM SHALL validate the complete payload before exposing it as a domain value.

IF validation fails
THEN THE SYSTEM SHALL return a typed validation error containing a safe field path and message.

### SF-3: Local persistence

WHEN an application saves a valid document, bookmark or preference profile
THE SYSTEM SHALL persist it in that application's IndexedDB database.

WHEN the browser restarts
THE SYSTEM SHALL restore the most recently committed value.

IF a write transaction fails
THEN THE SYSTEM SHALL leave the previously committed value readable and return a typed persistence error.

### SF-4: Bookmarks

WHEN a user bookmarks a block
THE SYSTEM SHALL store the document identifier, block identifier, creation time and optional user label.

WHEN a document update preserves a bookmarked block identifier
THE SYSTEM SHALL keep the bookmark resolvable.

IF an imported bookmark refers to a missing document or block
THEN THE SYSTEM SHALL reject that bookmark and report the invalid reference.

### SF-5: Search

WHEN a user searches a document with a non-empty query
THE SYSTEM SHALL return matching blocks in document order with enough context to identify the match.

WHEN the query differs only by case or Unicode normalization
THE SYSTEM SHALL return the same logical matches.

WHEN the query is empty after trimming
THE SYSTEM SHALL return an empty result without scanning the document.

### SF-6: Portable export and import

WHEN a user exports a document
THE SYSTEM SHALL produce a UTF-8 JSON payload containing schema version, document, eligible bookmarks and accessibility preferences without credentials or browser-local identifiers.

WHEN an application imports a supported payload
THE SYSTEM SHALL validate it before any local write and commit all accepted values atomically.

WHEN an exported payload is imported without modification
THE SYSTEM SHALL preserve document content, block identifiers, source references and timestamps.

WHEN an application exports a document with a selected block
THE SYSTEM SHALL include an optional portable resume target containing that block identifier.

WHEN an application imports a valid payload with a resolvable resume target
THE SYSTEM SHALL expose the referenced block as the initial reading position without changing the document content.

IF the payload uses an unsupported future schema version
THEN THE SYSTEM SHALL reject it without changing local data.

### SF-7: Accessibility preferences

WHEN a user changes a supported accessibility preference
THE SYSTEM SHALL validate and persist the new profile.

THE SYSTEM SHALL support font scale, line height, theme and reduced-motion preference in schema version 1.

IF a preference is outside its allowed range
THEN THE SYSTEM SHALL reject the update and retain the prior profile.

### SF-8: Application isolation

WHEN Reader and Captions are installed together
THE SYSTEM SHALL maintain independent runtime state and IndexedDB databases.

THE SYSTEM SHALL exchange documents only through an explicit export/import action in the MVP.

### SF-9: Privacy

THE SYSTEM SHALL NOT include secrets, access grants, raw audio or hidden page data in a portable export.

THE SYSTEM SHALL NOT emit full document or transcript content to diagnostic logs.

### SF-10: Cross-application continuity

WHEN Captions explicitly exports a selected finalized transcript block
THE SYSTEM SHALL make its block identifier available to Reader through the portable bundle.

WHEN Reader opens an imported bundle with a valid resume target
THE SYSTEM SHALL provide an explicit action to move to that block and expose its source time range when present.

## Acceptance properties

- Export followed by import is a lossless round trip for all valid schema-v1 documents.
- Applying the same accepted persisted value twice produces the same readable state.
- Invalid imports never create partial documents, bookmarks or preferences.
- Bookmark resolution remains stable when unrelated blocks are inserted or removed.
- A valid portable resume target resolves to the same block after export and import.
