# Captions Requirements

## Purpose

Captions is an independently installable desktop Chrome/Edge extension that captures audio from a user-selected browser tab, displays live captions and produces a searchable local transcript whose finalized segments can refer back to a supported HTML5 video moment.

## User stories

- As a learner with hearing loss, I want speech from a web lesson to appear as captions with low delay so I can follow the lesson.
- As a learner, I want finalized text to remain searchable so I can recover a sentence I missed.
- As a learner, I want to review the recent finalized captions while live captions continue so I can recover what I missed without losing my place.
- As a learner, I want to return from a transcript result to the corresponding moment in a supported video.
- As a privacy-conscious user, I want capture and transmission to begin and end only through explicit, visible controls.

## Requirements

### C-1: Disclosure and explicit activation

WHEN the user starts Captions for the first time
THE SYSTEM SHALL explain that selected-tab audio is sent to the configured speech provider through the project gateway.

WHEN the user activates Start Captions on an eligible tab
THE SYSTEM SHALL request capture through the browser's user-gesture flow and display an active capture status.

IF capture permission is denied or unavailable
THEN THE SYSTEM SHALL remain stopped and present a recoverable error.

THE SYSTEM SHALL NOT begin capture, reconnect a stopped session or transmit audio without an explicit user action.

### C-2: Audio continuity and lifecycle

WHEN tab capture begins
THE SYSTEM SHALL continue playing the tab audio to the user's output device.

WHEN the side panel closes while capture is active
THE SYSTEM SHALL keep the session state consistent and make the active session visible when the panel reopens.

WHEN the user activates Stop
THE SYSTEM SHALL stop media tracks, audio processing, client buffering, WebSocket transmission and the upstream speech session.

WHEN the captured tab closes or capture ends externally
THE SYSTEM SHALL stop the session and inform the user.

### C-3: Authorized speech streaming

WHEN Captions connects to the speech gateway
THE SYSTEM SHALL present a short-lived session credential and negotiate a supported audio format.

WHEN the credential is invalid, expired, over quota or already at its concurrency limit
THE SYSTEM SHALL reject streaming with a typed user-facing reason.

WHEN the gateway is starting after a quiet period
THE SYSTEM SHALL tell the user that the caption service is starting and what to do next, and SHALL NOT require the user to re-enter the access code.

THE SYSTEM SHALL NOT expose the speech-provider API key to extension code, browser storage or logs.

### C-4: Live transcript revisions

WHEN the speech provider returns an interim result
THE SYSTEM SHALL display it as provisional text associated with one session and segment.

WHEN a newer revision for the same segment arrives
THE SYSTEM SHALL replace the older provisional revision.

WHEN a final result arrives
THE SYSTEM SHALL persist one finalized segment and remove the corresponding provisional text.

WHEN a duplicate final or older revision arrives
THE SYSTEM SHALL ignore it without duplicating or reverting accepted text.

### C-5: Failure and gaps

WHEN the streaming connection is interrupted during an active session
THE SYSTEM SHALL display a reconnecting state and attempt a bounded reconnect according to policy.

IF audio cannot be delivered before the bounded client buffer expires
THEN THE SYSTEM SHALL add a visible transcript gap covering the lost time range.

IF reconnection exhausts its policy
THEN THE SYSTEM SHALL stop transmission, preserve finalized local transcript content and require an explicit user action to start another session.

WHEN the speech provider takes up to 10 seconds to open a stream
THE SYSTEM SHALL keep the stream and wait for the provider.

IF the speech provider has not opened within the bounded opening deadline
THEN THE SYSTEM SHALL end the stream with the typed reason `provider_unavailable` and release all reserved grant and gateway capacity.

THE SYSTEM SHALL wait for stream readiness on the client for longer than the gateway's opening deadline.

### C-6: Caption presentation

WHEN transcript results arrive
THE SYSTEM SHALL render provisional and final captions in logical reading order without moving keyboard focus.

WHILE provisional text changes during an active session
THE SYSTEM SHALL keep the current-caption region at a stable height and allow long text to be read without moving the rest of the panel.

THE SYSTEM SHALL visually distinguish provisional text from final text using more than color alone.

THE SYSTEM SHALL allow users to configure caption text size, foreground, background and reduced motion.

THE SYSTEM SHALL expose active, reconnecting, stopped and gap states in text and to assistive technology.

### C-7: Local transcript

WHEN a segment becomes final
THE SYSTEM SHALL store it locally as a caption block with a stable identifier, source URL and capture time range.

WHEN the user opens a completed session
THE SYSTEM SHALL show finalized segments and explicit gaps in chronological order.

THE SYSTEM SHALL NOT persist raw audio in the MVP.

### C-8: Search and bookmarks

WHEN the user searches a completed or active transcript
THE SYSTEM SHALL return matching finalized blocks in chronological order.

WHEN the user bookmarks a finalized segment
THE SYSTEM SHALL preserve the bookmark across extension restart.

THE SYSTEM SHALL NOT create durable bookmarks for provisional text.

### C-9: Supported media navigation

WHEN capture begins on the controlled demo page
THE SYSTEM SHALL observe the selected HTML5 media element's current time, pause, seek and playback-rate changes without changing playback.

WHEN media seeks or changes playback rate
THE SYSTEM SHALL create a new time-mapping epoch.

WHEN a finalized segment has a valid mapping
THE SYSTEM SHALL allow the user to navigate the demo media element to the mapped source time.

IF the media element or mapping is unavailable or ambiguous
THEN THE SYSTEM SHALL retain the transcript result and disable navigation with an explanation.

### C-10: Export to Reader

WHEN the user exports a completed or active transcript
THE SYSTEM SHALL produce a valid shared transfer bundle containing finalized caption blocks, gaps, source references, eligible bookmarks and no credentials or raw audio.

WHEN the user explicitly copies an exported bundle for Reader
THE SYSTEM SHALL copy the same validated bundle with its selected resume target, report success or failure, and keep the downloaded file available as a fallback.

IF provisional text is visible
THEN THE SYSTEM SHALL exclude it from the portable document until it becomes final.

### C-11: Keyboard and screen-reader operation

THE SYSTEM SHALL expose Start, Stop, search, bookmark, source navigation, preferences and export through keyboard-operable native controls.

THE SYSTEM SHALL keep focus visible and stable as captions update.

THE SYSTEM SHALL NOT announce every provisional revision through a live region by default.

### C-12: Session limits and privacy

THE GATEWAY SHALL enforce per-grant expiry, concurrency, maximum session duration and total audio quota.

THE SYSTEM SHALL NOT log raw audio, full transcript content, credentials or reusable access codes.

WHEN a session ends
THE GATEWAY SHALL close the upstream provider connection and release its reserved capacity.

### C-13: Missed-moment recovery

WHEN the user activates Recover missed moment during an active caption session
THE SYSTEM SHALL show the preceding 45 seconds of finalized caption blocks and explicit gaps, ending at the activation time.

WHILE the user reviews the recovery window
THE SYSTEM SHALL continue processing live captions, SHALL avoid moving keyboard focus or scrolling the recovery content, and SHALL expose the count of newer finalized blocks.

WHEN the user activates Return to live captions
THE SYSTEM SHALL return to the current finalized-caption position through an explicit user action.

IF the recovery window contains a mapped source range
THEN THE SYSTEM SHALL expose a keyboard-operable action to navigate to the first mapped segment.

WHEN the user exports from a recovery window
THE SYSTEM SHALL use the selected finalized segment as the portable bundle resume target.

## MVP acceptance scenario

Given the controlled demo video, a keyboard-only user can read the disclosure, start captions, continue hearing the video, see provisional text become final, activate Recover missed moment, inspect the preceding finalized captions without losing new results, return to live captions, pause and seek the video, search a finalized phrase, return to its mapped moment, bookmark it, export the selected transcript segment to Reader, stop capture and reopen the saved transcript after restarting the extension.

## Measured targets

Targets are evaluated on the controlled demo setup and recorded hardware/network profile:

- preliminary caption p95 latency at or below 2 seconds;
- no duplicate final segments in a 20-minute run;
- Stop completes resource cleanup within 2 seconds;
- reconnect policy is bounded and produces an explicit gap when audio is lost.
