/**
 * Media observation state of one capture session, owned by the session coordinator (C-9).
 * Pure and browser-free.
 *
 * - Reports from the content script arrive in wall-clock time; the offscreen document reports the
 *   wall-clock time of capture second 0 (`captureOriginEpochMs`). Reports are kept until that
 *   origin is known, then folded into a `MediaTimeline`. A refined origin rebuilds the timeline.
 * - Report order is enforced with the shared sequence guard; a duplicate or older report is
 *   dropped.
 * - Memory is bounded: once the timeline is ambiguous or detached nothing more is kept, and at
 *   `MAX_MEDIA_REPORTS` the rest of the session becomes ambiguous.
 */
import { acceptSequence, INITIAL_SEQUENCE, type SequenceState } from "@accessibility/core/speech-protocol";
import type { MediaUnavailableReason } from "../protocol/media-messages";
import type { TranscriptView } from "../transcript/transcript-reducer";
import {
  ambiguousAt,
  buildMediaTimeline,
  mapCaptureRange,
  observeMedia,
  toCaptureObservation,
  type MediaObservation,
  type MediaStateReport,
  type MediaTimeline,
} from "./time-mapping";

export const MAX_MEDIA_REPORTS = 5_000;

/**
 * - `none`: no supported media for this session (not the demo page, or the observer has not
 *   reported yet). The panel shows no navigation controls.
 * - `observing`: the demo video is being observed; mapped captions can navigate while capturing.
 * - `unavailable`: the demo page has no single verified video element.
 * - `detached`: the observer went away (page navigated or closed) during the session.
 */
export const MEDIA_STATUSES = ["none", "observing", "unavailable", "detached"] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

export interface MediaView {
  readonly status: MediaStatus;
}

export interface MediaSessionState {
  readonly status: MediaStatus;
  readonly unavailableReason: MediaUnavailableReason | null;
  readonly reports: readonly MediaStateReport[];
  readonly detachedAtMs: number | null;
  readonly overflowed: boolean;
  readonly originEpochMs: number | null;
  readonly sequence: SequenceState;
  /** `null` until the capture origin is known. */
  readonly timeline: MediaTimeline | null;
}

export const NEW_MEDIA_SESSION: MediaSessionState = {
  status: "none",
  unavailableReason: null,
  reports: [],
  detachedAtMs: null,
  overflowed: false,
  originEpochMs: null,
  sequence: INITIAL_SEQUENCE,
  timeline: null,
};

export type MediaInput =
  | { readonly type: "state"; readonly seq: number; readonly state: MediaStateReport }
  | { readonly type: "unavailable"; readonly seq: number; readonly reason: MediaUnavailableReason }
  | { readonly type: "detached"; readonly wallClockMs: number }
  | { readonly type: "capture-origin"; readonly captureOriginEpochMs: number };

export type MediaReduction =
  | { readonly changed: true; readonly state: MediaSessionState }
  | { readonly changed: false; readonly state: MediaSessionState; readonly rejection?: "duplicate" | "out_of_order" };

export function reduceMediaSession(state: MediaSessionState, input: MediaInput): MediaReduction {
  switch (input.type) {
    case "capture-origin": {
      if (state.originEpochMs === input.captureOriginEpochMs) return { changed: false, state };
      return changed(rebuild({ ...state, originEpochMs: input.captureOriginEpochMs }));
    }
    case "detached": {
      if (state.detachedAtMs !== null || state.status === "none") return { changed: false, state };
      const next: MediaSessionState = {
        ...state,
        status: state.status === "observing" ? "detached" : state.status,
        detachedAtMs: input.wallClockMs,
      };
      return changed(
        next.timeline === null || next.originEpochMs === null
          ? next
          : { ...next, timeline: observeMedia(next.timeline, detachedObservation(next.timeline, input.wallClockMs, next.originEpochMs)) },
      );
    }
    case "unavailable":
    case "state": {
      if (state.detachedAtMs !== null) return { changed: false, state };
      const verdict = acceptSequence(state.sequence, input.seq);
      if (!verdict.accepted) return { changed: false, state, rejection: verdict.rejection };
      const sequenced: MediaSessionState = { ...state, sequence: verdict.state };
      if (input.type === "unavailable") {
        return changed({ ...sequenced, status: "unavailable", unavailableReason: input.reason });
      }
      const observing: MediaSessionState = { ...sequenced, status: "observing", unavailableReason: null };
      const timeline = observing.timeline;
      if (timeline !== null && (timeline.ambiguousFromSeconds !== null || timeline.detachedAtSeconds !== null)) {
        return changed(observing); // nothing later can change the mapping; do not keep the report
      }
      if (observing.reports.length >= MAX_MEDIA_REPORTS) {
        return changed(rebuild({ ...observing, overflowed: true }));
      }
      const withReport: MediaSessionState = { ...observing, reports: [...observing.reports, input.state] };
      if (timeline === null || withReport.originEpochMs === null) return changed(withReport);
      return changed({
        ...withReport,
        timeline: observeMedia(timeline, toCaptureObservation(input.state, withReport.originEpochMs)),
      });
    }
  }
}

/** The transcript view with a media mapping on every caption entry, when media is observed. */
export function annotateTranscriptView(view: TranscriptView, media: MediaSessionState): TranscriptView {
  if (media.status === "none") return view;
  return {
    ...view,
    entries: view.entries.map((entry) =>
      entry.kind === "caption" ? { ...entry, media: mapCaptureRange(media.timeline, entry.range) } : entry,
    ),
  };
}

export function mediaView(media: MediaSessionState): MediaView {
  return { status: media.status };
}

function rebuild(state: MediaSessionState): MediaSessionState {
  const origin = state.originEpochMs;
  if (origin === null) return { ...state, timeline: null };
  let timeline = buildMediaTimeline(state.reports.map((report) => toCaptureObservation(report, origin)));
  if (state.overflowed) timeline = ambiguousAt(timeline, timeline.lastObservedSeconds ?? 0);
  if (state.detachedAtMs !== null) timeline = observeMedia(timeline, detachedObservation(timeline, state.detachedAtMs, origin));
  return { ...state, timeline };
}

function detachedObservation(timeline: MediaTimeline, wallClockMs: number, origin: number): MediaObservation {
  // A detach reported out of order with the last report is clamped to it, not treated as a clock jump.
  const captureSeconds = Math.max((wallClockMs - origin) / 1000, timeline.lastObservedSeconds ?? Number.NEGATIVE_INFINITY);
  return { cause: "detached" as const, captureSeconds, mediaSeconds: 0, playbackRate: 1, playing: false };
}

function changed(state: MediaSessionState): MediaReduction {
  return { changed: true, state };
}
