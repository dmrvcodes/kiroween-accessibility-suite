/**
 * Content-script adapter for the controlled demo video (C-9). DOM only; no extension APIs, so it
 * is tested with a jsdom element.
 *
 * - Observation never changes playback: it only adds event listeners and reads `currentTime`,
 *   `playbackRate`, `paused`, `ended`, `seeking` and `readyState`.
 * - `seekMediaElement` is the only write, and only `currentTime`. It never calls `play()` or
 *   `pause()`: a playing video keeps playing from the new time and a paused one stays paused.
 */
import { DEMO_MEDIA_SELECTOR } from "./demo-origin";
import type { MediaCause, MediaStateReport } from "./time-mapping";

/** `HTMLMediaElement.HAVE_FUTURE_DATA`: enough data to advance playback. */
const HAVE_FUTURE_DATA = 3;
const HAVE_METADATA = 1;

const OBSERVED_EVENTS = ["playing", "pause", "waiting", "seeking", "seeked", "ratechange", "ended", "emptied"] as const satisfies readonly MediaCause[];

export type FindMediaResult =
  | { readonly ok: true; readonly element: HTMLMediaElement }
  | { readonly ok: false; readonly reason: "no_media_element" | "multiple_media_elements" };

/** Exactly one verified element; none or several is reported instead of guessing. */
export function findDemoMedia(root: ParentNode): FindMediaResult {
  const found = [...root.querySelectorAll(DEMO_MEDIA_SELECTOR)].filter(
    (element): element is HTMLMediaElement => element instanceof HTMLMediaElement,
  );
  if (found.length === 0) return { ok: false, reason: "no_media_element" };
  if (found.length > 1) return { ok: false, reason: "multiple_media_elements" };
  return { ok: true, element: found[0] as HTMLMediaElement };
}

export function readMediaState(element: HTMLMediaElement, cause: MediaCause, wallClockMs: number): MediaStateReport {
  return {
    cause,
    wallClockMs,
    mediaSeconds: element.currentTime,
    playbackRate: element.playbackRate,
    playing: isAdvancing(element, cause),
  };
}

/**
 * Reports the current state at once (`observed`) and then on every state change. Returns a
 * function that removes every listener; it is safe to call more than once.
 */
export function observeMediaElement(
  element: HTMLMediaElement,
  report: (state: MediaStateReport) => void,
  now: () => number,
): () => void {
  const listeners = OBSERVED_EVENTS.map((cause) => {
    const listener = (): void => report(readMediaState(element, cause, now()));
    element.addEventListener(cause, listener);
    return [cause, listener] as const;
  });
  report(readMediaState(element, "observed", now()));
  let detached = false;
  return () => {
    if (detached) return;
    detached = true;
    for (const [cause, listener] of listeners) element.removeEventListener(cause, listener);
  };
}

export type SeekOutcome =
  | { readonly ok: true; readonly mediaSeconds: number }
  | { readonly ok: false; readonly reason: "not_seekable" };

/** Moves the video to `mediaSeconds` (clamped to its duration). Never starts or pauses playback. */
export function seekMediaElement(element: HTMLMediaElement, mediaSeconds: number): SeekOutcome {
  if (!Number.isFinite(mediaSeconds) || mediaSeconds < 0 || element.readyState < HAVE_METADATA) {
    return { ok: false, reason: "not_seekable" };
  }
  const duration = element.duration;
  const target = Number.isFinite(duration) ? Math.min(mediaSeconds, duration) : mediaSeconds;
  element.currentTime = target;
  return { ok: true, mediaSeconds: target };
}

function isAdvancing(element: HTMLMediaElement, cause: MediaCause): boolean {
  switch (cause) {
    case "pause":
    case "waiting":
    case "seeking":
    case "ended":
    case "emptied":
      return false;
    case "playing":
      return !element.paused;
    case "observed":
    case "seeked":
    case "ratechange":
      return !element.paused && !element.ended && !element.seeking && element.readyState >= HAVE_FUTURE_DATA;
  }
}
