# Product direction

## Mission

Help learners with low vision or hearing loss consume web lessons and recover information they could not comfortably see or hear.

This repository is a Kiroween 2026 **Skeleton Crew** submission. It must demonstrate two independently installable applications built from one clear, reusable foundation:

- **Reader** transforms a web lesson into a focused reading and text-to-speech experience.
- **Captions** turns user-selected tab audio into live captions and a searchable transcript with a recovery view for missed moments.

The connection between them is the shared accessible document model. A transcript exported by Captions can be imported and consumed by Reader.

## Target users

1. A learner with low vision who needs larger text, strong contrast, predictable navigation and paragraph-level speech.
2. A learner with hearing loss who needs low-latency captions, a persistent transcript, search and a way to recover a missed moment without losing the live lesson.

Do not assume that all users with the same disability have the same needs. Keep preferences explicit, reversible and locally persisted.

## MVP boundaries

- Target desktop Chrome and Edge.
- Support English UI and English speech first.
- Optimize the judged path for the controlled page in `apps/demo`.
- Reader supports articles and user-selected page text.
- Captions supports user-selected tab audio and one verified HTML5 video adapter.
- Data is local-first. Audio may be streamed to the configured speech provider only after explicit user action and disclosure.
- The hosted gateway is limited to hackathon evaluation and invited testing.

## Out of scope for MVP

- Medical or diagnostic claims.
- Sign-language generation.
- OCR and AI image description.
- Mobile browser distribution.
- Safari and Firefox packaging.
- Multi-user collaboration and cloud synchronization.
- Capturing system audio without an explicit browser permission flow.
- Supporting every proprietary media player.

## Product principles

- A feature must solve an observable user task.
- The primary flow must work without creating an account.
- Every automated result must expose its source or time range.
- Loss, uncertainty and unsupported states must be visible to the user.
- Recovery must preserve the distinction between finalized text, provisional text and known missing audio.
- Switching from Captions to Reader must preserve the user's selected transcript position when the portable bundle supports it.
- The demo must show working behavior end to end within three minutes.
- Prefer a reliable narrow scenario over incomplete platform breadth.

## Success criteria

- A keyboard-only user can complete the main Reader and Captions flows.
- Reader preferences survive browser restart.
- Captions can run for a 20-minute demo lesson without duplicate final segments.
- A user can search the transcript and return to the corresponding supported video moment.
- A user can inspect the previous 45 seconds of finalized captions, see new live-caption activity while doing so and deliberately return to the live lesson.
- A Captions document survives export and Reader import without losing block IDs or source timestamps.
- At least one representative user from each target group evaluates the relevant flow before submission.
