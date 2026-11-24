import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildMediaTimeline,
  captureToMedia,
  EMPTY_MEDIA_TIMELINE,
  mapCaptureRange,
  MEDIA_DRIFT_TOLERANCE_SECONDS,
  mediaToCapture,
  toCaptureObservation,
  type MediaCause,
  type MediaObservation,
  type MediaTimeline,
} from "../src/media/time-mapping";

const obs = (
  captureSeconds: number,
  cause: MediaObservation["cause"],
  mediaSeconds: number,
  playing: boolean,
  playbackRate = 1,
): MediaObservation => ({ captureSeconds, cause, mediaSeconds, playing, playbackRate });

describe("media time mapping (C-9)", () => {
  it("maps a caption inside one playing epoch and refuses one across a pause", () => {
    const timeline = buildMediaTimeline([
      obs(1, "observed", 0, false),
      obs(2, "playing", 0, true),
      obs(10, "pause", 8, false),
      obs(14, "playing", 8, true),
    ]);
    expect(timeline.epochs).toEqual([
      { captureStartSeconds: 2, mediaStartSeconds: 0, playbackRate: 1, endedAtCaptureSeconds: 10 },
      { captureStartSeconds: 14, mediaStartSeconds: 8, playbackRate: 1 },
    ]);
    expect(mapCaptureRange(timeline, { startSeconds: 4, endSeconds: 6 })).toEqual({ status: "mapped", startSeconds: 2, endSeconds: 4 });
    expect(mapCaptureRange(timeline, { startSeconds: 15, endSeconds: 17 })).toEqual({ status: "mapped", startSeconds: 9, endSeconds: 11 });
    expect(mapCaptureRange(timeline, { startSeconds: 9, endSeconds: 11 })).toEqual({ status: "unmapped", reason: "paused" });
    expect(mapCaptureRange(timeline, { startSeconds: 11, endSeconds: 13 })).toEqual({ status: "unmapped", reason: "paused" });
    expect(mapCaptureRange(timeline, { startSeconds: 9, endSeconds: 15 })).toEqual({ status: "unmapped", reason: "spans_epochs" });
    expect(mapCaptureRange(timeline, { startSeconds: 0.5, endSeconds: 3 })).toEqual({ status: "unmapped", reason: "before_capture" });
  });

  it("starts a new epoch on seek and on rate change, and scales by the rate", () => {
    const timeline = buildMediaTimeline([
      obs(0, "observed", 0, true),
      obs(5, "seeking", 5, false),
      obs(5.2, "seeked", 30, true),
      obs(10, "ratechange", 34.8, true, 2),
    ]);
    expect(timeline.epochs.map((epoch) => [epoch.captureStartSeconds, epoch.mediaStartSeconds, epoch.playbackRate])).toEqual([
      [0, 0, 1],
      [5.2, 30, 1],
      [10, 34.8, 2],
    ]);
    const mapped = mapCaptureRange(timeline, { startSeconds: 11, endSeconds: 13 });
    expect(mapped.status).toBe("mapped");
    if (mapped.status === "mapped") {
      expect(mapped.startSeconds).toBeCloseTo(36.8);
      expect(mapped.endSeconds - mapped.startSeconds).toBeCloseTo(4);
    }
    expect(mapCaptureRange(timeline, { startSeconds: 9, endSeconds: 11 })).toEqual({ status: "unmapped", reason: "spans_epochs" });
  });

  it("keeps one epoch for a repeated playing report that matches the prediction, and splits on a jump", () => {
    const steady = buildMediaTimeline([obs(0, "playing", 0, true), obs(4, "playing", 4 + MEDIA_DRIFT_TOLERANCE_SECONDS / 2, true)]);
    expect(steady.epochs).toHaveLength(1);
    const jumped = buildMediaTimeline([obs(0, "playing", 0, true), obs(4, "playing", 20, true)]);
    expect(jumped.epochs).toHaveLength(2);
  });

  it("reports no_media without observations and after detach, and ambiguous after a clock going backwards", () => {
    expect(mapCaptureRange(null, { startSeconds: 0, endSeconds: 1 })).toEqual({ status: "unmapped", reason: "no_media" });
    expect(mapCaptureRange(EMPTY_MEDIA_TIMELINE, { startSeconds: 0, endSeconds: 1 })).toEqual({ status: "unmapped", reason: "no_media" });
    const detached = buildMediaTimeline([obs(0, "playing", 0, true), obs(10, "detached", 0, false)]);
    expect(mapCaptureRange(detached, { startSeconds: 2, endSeconds: 4 }).status).toBe("mapped");
    expect(mapCaptureRange(detached, { startSeconds: 9, endSeconds: 12 })).toEqual({ status: "unmapped", reason: "no_media" });
    const backwards = buildMediaTimeline([obs(0, "playing", 0, true), obs(10, "pause", 10, false), obs(8, "playing", 10, true)]);
    expect(backwards.ambiguousFromSeconds).toBe(10);
    expect(mapCaptureRange(backwards, { startSeconds: 2, endSeconds: 4 }).status).toBe("mapped");
    expect(mapCaptureRange(backwards, { startSeconds: 9, endSeconds: 11 })).toEqual({ status: "unmapped", reason: "ambiguous" });
  });

  it("converts wall-clock reports with the capture origin", () => {
    const observation = toCaptureObservation(
      { cause: "playing", wallClockMs: 1_500, mediaSeconds: 3, playbackRate: 1, playing: true },
      1_000,
    );
    expect(observation.captureSeconds).toBe(0.5);
  });
});

// ---- Property-based tests -----------------------------------------------------------------

const CAUSES: readonly MediaCause[] = ["observed", "playing", "pause", "waiting", "seeking", "seeked", "ratechange", "ended"];

/** Random media sessions: increasing capture times, arbitrary causes, positions, rates and play states. */
const observationsArb = fc
  .array(
    fc.record({
      step: fc.double({ min: 0, max: 20, noNaN: true }),
      cause: fc.constantFrom(...CAUSES),
      mediaSeconds: fc.double({ min: 0, max: 600, noNaN: true }),
      playing: fc.boolean(),
      playbackRate: fc.constantFrom(0.5, 1, 1.25, 1.5, 2),
    }),
    { maxLength: 40 },
  )
  .map((items) => {
    let t = 0;
    return items.map(({ step, ...rest }): MediaObservation => {
      t += step;
      return { ...rest, captureSeconds: t };
    });
  });

/** Every epoch boundary: an epoch start or end. */
function boundaries(timeline: MediaTimeline): readonly number[] {
  return timeline.epochs.flatMap((epoch) =>
    epoch.endedAtCaptureSeconds === undefined ? [epoch.captureStartSeconds] : [epoch.captureStartSeconds, epoch.endedAtCaptureSeconds],
  );
}

describe("media time mapping properties (C-9)", () => {
  /** **Validates: Requirements C-9** — pause, seek and rate-change sequences give valid epochs. */
  it("any event sequence yields sorted, disjoint epochs with positive length and rate, only the last open", () => {
    fc.assert(
      fc.property(observationsArb, (observations) => {
        const timeline = buildMediaTimeline(observations);
        timeline.epochs.forEach((epoch, index) => {
          expect(epoch.playbackRate).toBeGreaterThan(0);
          expect(epoch.mediaStartSeconds).toBeGreaterThanOrEqual(0);
          if (epoch.endedAtCaptureSeconds === undefined) {
            expect(index).toBe(timeline.epochs.length - 1);
          } else {
            expect(epoch.endedAtCaptureSeconds).toBeGreaterThan(epoch.captureStartSeconds);
          }
          const next = timeline.epochs[index + 1];
          if (next !== undefined) {
            expect(epoch.endedAtCaptureSeconds).toBeDefined();
            expect(next.captureStartSeconds).toBeGreaterThanOrEqual(epoch.endedAtCaptureSeconds ?? Number.NaN);
          }
        });
        // A media state that is not advancing never leaves an epoch open.
        const last = observations.at(-1);
        if (last !== undefined && (!last.playing || ["pause", "waiting", "seeking", "ended"].includes(last.cause))) {
          expect(timeline.epochs.every((epoch) => epoch.endedAtCaptureSeconds !== undefined)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  /** **Validates: Requirements C-9** — a mapped range converts back to the same capture range, scaled by the rate. */
  it("mapping is inverse-consistent within an epoch and scales the duration by the playback rate", () => {
    fc.assert(
      fc.property(
        observationsArb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (observations, a, b) => {
          const timeline = buildMediaTimeline(observations);
          for (const epoch of timeline.epochs) {
            const end = epoch.endedAtCaptureSeconds ?? epoch.captureStartSeconds + 30;
            const length = end - epoch.captureStartSeconds;
            const start = epoch.captureStartSeconds + Math.min(a, b) * length;
            const stop = epoch.captureStartSeconds + Math.max(a, b) * length;
            const mapped = mapCaptureRange(timeline, { startSeconds: start, endSeconds: stop });
            expect(mapped.status).toBe("mapped");
            if (mapped.status !== "mapped") continue;
            // A zero-length range exactly on a shared boundary lies in two epochs; the mapping must be
            // the inverse of (at least) one epoch that contains the range.
            const containing = timeline.epochs.filter(
              (candidate) =>
                candidate.captureStartSeconds <= start && stop <= (candidate.endedAtCaptureSeconds ?? Number.POSITIVE_INFINITY),
            );
            const close = (x: number, y: number): boolean => Math.abs(x - y) < 1e-6;
            expect(
              containing.some(
                (candidate) =>
                  close(mediaToCapture(candidate, mapped.startSeconds), start) &&
                  close(mediaToCapture(candidate, mapped.endSeconds), stop) &&
                  close(captureToMedia(candidate, mediaToCapture(candidate, mapped.startSeconds)), mapped.startSeconds) &&
                  close(mapped.endSeconds - mapped.startSeconds, (stop - start) * candidate.playbackRate),
              ),
            ).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  /** **Validates: Requirements C-9, C-13** — a segment spanning a pause, seek or rate change is never mapped. */
  it("never maps a range that crosses an epoch boundary", () => {
    fc.assert(
      fc.property(
        observationsArb,
        fc.double({ min: 0.001, max: 5, noNaN: true }),
        fc.double({ min: 0.001, max: 5, noNaN: true }),
        (observations, before, after) => {
          const timeline = buildMediaTimeline(observations);
          for (const boundary of boundaries(timeline)) {
            const range = { startSeconds: boundary - before, endSeconds: boundary + after };
            expect(mapCaptureRange(timeline, range).status).toBe("unmapped");
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
