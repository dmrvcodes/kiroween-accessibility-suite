/**
 * Media-time mapping for the controlled demo video (C-9). Pure and browser-free.
 *
 * Two clocks
 * - Capture time: seconds of captured tab audio since the first AudioWorklet sample of the
 *   session (Task 4). Transcript ranges, gaps and the recovery window use it.
 * - Media time: `HTMLMediaElement.currentTime` of the observed video. It pauses, seeks and runs at
 *   `playbackRate`.
 *
 * The content script reports media state changes with a wall-clock time (`Date.now()`), and the
 * offscreen document reports the wall-clock time of capture second 0 (`captureOriginEpochMs`).
 * `toCaptureObservation` converts one into the other; see the Task 12 note in the Captions
 * tasks for the clock-alignment tolerance.
 *
 * Epochs
 * - An epoch is an interval of capture time during which media time advanced continuously:
 *   `media = mediaStart + (capture - captureStart) * playbackRate`.
 * - Pause, buffering (`waiting`), seeking, ended, emptied and detach close the open epoch.
 * - Play (`playing`), a completed seek while playing, a playback-rate change and an unexplained
 *   jump in media time start a new epoch. A seek or rate change always ends the previous epoch,
 *   so one epoch never covers two media positions for the same capture time.
 * - Epochs are sorted, disjoint and have positive length; only the last one may be open.
 *
 * Mapping (`mapCaptureRange`): a capture range is mapped only when one epoch covers it
 * completely. Anything else is `unmapped` with a reason, and navigation is disabled. No
 * contiguous-set mapping is attempted: two adjacent epochs always differ in media position or
 * rate, so a range across them has no single media range.
 */
import type { TimeRange } from "@accessibility/core/speech-protocol";

/** Why the content script reported the media state. */
export const MEDIA_CAUSES = [
  "observed",
  "playing",
  "pause",
  "waiting",
  "seeking",
  "seeked",
  "ratechange",
  "ended",
  "emptied",
] as const;
export type MediaCause = (typeof MEDIA_CAUSES)[number];

/** A media state report as the content script sends it (wall-clock time). */
export interface MediaStateReport {
  readonly cause: MediaCause;
  /** `Date.now()` in the page when the event was handled. */
  readonly wallClockMs: number;
  /** `currentTime` in seconds. */
  readonly mediaSeconds: number;
  readonly playbackRate: number;
  /** True when media time is advancing (not paused, ended, seeking or waiting for data). */
  readonly playing: boolean;
}

/** A media state report on the capture clock. */
export interface MediaObservation {
  readonly cause: MediaCause | "detached";
  readonly captureSeconds: number;
  readonly mediaSeconds: number;
  readonly playbackRate: number;
  readonly playing: boolean;
}

export interface MediaEpoch {
  readonly captureStartSeconds: number;
  readonly mediaStartSeconds: number;
  readonly playbackRate: number;
  /** Absent while the epoch is open (the media is still playing continuously). */
  readonly endedAtCaptureSeconds?: number;
}

export interface MediaTimeline {
  /** Capture time of the first observation; nothing earlier can be mapped. */
  readonly observedFromSeconds: number | null;
  readonly lastObservedSeconds: number | null;
  readonly epochs: readonly MediaEpoch[];
  /** From this capture time on, observations were inconsistent; later ranges are ambiguous. */
  readonly ambiguousFromSeconds: number | null;
  /** The media element went away (page navigated, element emptied or observer released). */
  readonly detachedAtSeconds: number | null;
}

export const UNMAPPED_REASONS = ["no_media", "paused", "spans_epochs", "before_capture", "ambiguous"] as const;
export type UnmappedReason = (typeof UNMAPPED_REASONS)[number];

export type MediaMapping =
  | { readonly status: "mapped"; readonly startSeconds: number; readonly endSeconds: number }
  | { readonly status: "unmapped"; readonly reason: UnmappedReason };

export const EMPTY_MEDIA_TIMELINE: MediaTimeline = {
  observedFromSeconds: null,
  lastObservedSeconds: null,
  epochs: [],
  ambiguousFromSeconds: null,
  detachedAtSeconds: null,
};

/** A reported media position further than this from the open epoch's prediction starts a new epoch. */
export const MEDIA_DRIFT_TOLERANCE_SECONDS = 0.5;
/** More epochs than this in one session makes the rest of the timeline ambiguous (bounded memory). */
export const MAX_MEDIA_EPOCHS = 1_000;

export function toCaptureObservation(report: MediaStateReport, captureOriginEpochMs: number): MediaObservation {
  return {
    cause: report.cause,
    captureSeconds: (report.wallClockMs - captureOriginEpochMs) / 1000,
    mediaSeconds: report.mediaSeconds,
    playbackRate: report.playbackRate,
    playing: report.playing,
  };
}

/** Applies one observation. Returns the same object when nothing changes. */
export function observeMedia(timeline: MediaTimeline, observation: MediaObservation): MediaTimeline {
  if (timeline.detachedAtSeconds !== null || timeline.ambiguousFromSeconds !== null) return timeline;
  const t = observation.captureSeconds;
  const last = timeline.lastObservedSeconds;
  if (!Number.isFinite(t) || !Number.isFinite(observation.mediaSeconds) || observation.mediaSeconds < 0) {
    return ambiguousAt(timeline, last ?? 0);
  }
  if (last !== null && t < last) {
    // The clocks went backwards (or reports were reordered): nothing after `last` can be trusted.
    return ambiguousAt(timeline, last);
  }
  const base: MediaTimeline = { ...timeline, observedFromSeconds: timeline.observedFromSeconds ?? t, lastObservedSeconds: t };

  if (observation.cause === "detached" || observation.cause === "emptied") {
    return { ...closeOpen(base, t), detachedAtSeconds: t };
  }
  const advancing =
    observation.playing &&
    observation.cause !== "pause" &&
    observation.cause !== "waiting" &&
    observation.cause !== "seeking" &&
    observation.cause !== "ended" &&
    Number.isFinite(observation.playbackRate) &&
    observation.playbackRate > 0;
  if (!advancing) return closeOpen(base, t);

  const open = openEpoch(base);
  if (open !== null) {
    const predicted = captureToMedia(open, t);
    const continuous =
      observation.cause !== "seeked" &&
      observation.playbackRate === open.playbackRate &&
      Math.abs(predicted - observation.mediaSeconds) <= MEDIA_DRIFT_TOLERANCE_SECONDS;
    if (continuous) return base;
  }
  const closed = closeOpen(base, t);
  if (closed.epochs.length >= MAX_MEDIA_EPOCHS) return ambiguousAt(closed, t);
  return {
    ...closed,
    epochs: [
      ...closed.epochs,
      { captureStartSeconds: t, mediaStartSeconds: observation.mediaSeconds, playbackRate: observation.playbackRate },
    ],
  };
}

/** Folds observations in order. */
export function buildMediaTimeline(observations: readonly MediaObservation[]): MediaTimeline {
  return observations.reduce(observeMedia, EMPTY_MEDIA_TIMELINE);
}

export function captureToMedia(epoch: MediaEpoch, captureSeconds: number): number {
  return epoch.mediaStartSeconds + (captureSeconds - epoch.captureStartSeconds) * epoch.playbackRate;
}

export function mediaToCapture(epoch: MediaEpoch, mediaSeconds: number): number {
  return epoch.captureStartSeconds + (mediaSeconds - epoch.mediaStartSeconds) / epoch.playbackRate;
}

/** Maps a finalized capture range to media time, or explains why it cannot be mapped. */
export function mapCaptureRange(timeline: MediaTimeline | null, range: TimeRange): MediaMapping {
  if (timeline === null || timeline.observedFromSeconds === null) return unmapped("no_media");
  if (range.startSeconds < timeline.observedFromSeconds) return unmapped("before_capture");
  if (timeline.detachedAtSeconds !== null && range.endSeconds > timeline.detachedAtSeconds) return unmapped("no_media");
  if (timeline.ambiguousFromSeconds !== null && range.endSeconds > timeline.ambiguousFromSeconds) {
    return unmapped("ambiguous");
  }
  let overlapping = 0;
  for (const epoch of timeline.epochs) {
    const end = epoch.endedAtCaptureSeconds ?? Number.POSITIVE_INFINITY;
    if (epoch.captureStartSeconds <= range.startSeconds && range.endSeconds <= end) {
      return {
        status: "mapped",
        startSeconds: captureToMedia(epoch, range.startSeconds),
        endSeconds: captureToMedia(epoch, range.endSeconds),
      };
    }
    if (epoch.captureStartSeconds < range.endSeconds && end > range.startSeconds) overlapping += 1;
  }
  return unmapped(overlapping >= 2 ? "spans_epochs" : "paused");
}

function unmapped(reason: UnmappedReason): MediaMapping {
  return { status: "unmapped", reason };
}

function openEpoch(timeline: MediaTimeline): MediaEpoch | null {
  const last = timeline.epochs.at(-1);
  return last !== undefined && last.endedAtCaptureSeconds === undefined ? last : null;
}

/** Closes the open epoch at `t`; an epoch that would have no length is dropped. */
function closeOpen(timeline: MediaTimeline, t: number): MediaTimeline {
  const open = openEpoch(timeline);
  if (open === null) return timeline;
  const rest = timeline.epochs.slice(0, -1);
  return {
    ...timeline,
    epochs: t > open.captureStartSeconds ? [...rest, { ...open, endedAtCaptureSeconds: t }] : rest,
  };
}

/** Marks everything from `t` on as ambiguous (used when observations had to be dropped). */
export function ambiguousAt(timeline: MediaTimeline, t: number): MediaTimeline {
  return { ...closeOpen(timeline, t), ambiguousFromSeconds: t };
}
