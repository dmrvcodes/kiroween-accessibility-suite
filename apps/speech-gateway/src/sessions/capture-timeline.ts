/**
 * Maps provider time back to capture time (C-5, C-7).
 *
 * The provider sees accepted frames concatenated. Capture time comes from each frame's
 * `startSample`, which jumps forward when the client dropped audio (bounded queue overflow).
 * The timeline records contiguous runs so a transcript range after a gap keeps its true
 * capture position instead of pretending the audio was continuous.
 */
import type { TimeRange } from "@accessibility/core/speech-protocol";
import type { ProviderTimeRange } from "../providers/speech-provider";

interface Run {
  /** First sample of this run in provider (concatenated) time. */
  readonly providerStart: number;
  /** First sample of this run in capture time. */
  readonly captureStart: number;
  sampleCount: number;
}

export class CaptureTimeline {
  readonly #sampleRateHz: number;
  readonly #runs: Run[] = [];
  #totalSamples = 0;

  constructor(sampleRateHz: number) {
    this.#sampleRateHz = sampleRateHz;
  }

  get totalSamples(): number {
    return this.#totalSamples;
  }

  get receivedSeconds(): number {
    return this.#totalSamples / this.#sampleRateHz;
  }

  /** Records an accepted frame. Callers guarantee `startSample` does not overlap earlier frames. */
  append(startSample: number, sampleCount: number): void {
    const last = this.#runs.at(-1);
    if (last !== undefined && last.captureStart + last.sampleCount === startSample) {
      last.sampleCount += sampleCount;
    } else {
      this.#runs.push({ providerStart: this.#totalSamples, captureStart: startSample, sampleCount });
    }
    this.#totalSamples += sampleCount;
  }

  toCaptureRange(range: ProviderTimeRange): TimeRange {
    const start = this.#toCaptureSample(range.startSeconds, "start");
    const end = Math.max(start, this.#toCaptureSample(range.endSeconds, "end"));
    return { startSeconds: start / this.#sampleRateHz, endSeconds: end / this.#sampleRateHz };
  }

  /**
   * At a run boundary the same provider sample is both the end of one run and the start of
   * the next; a range start belongs to the later run and a range end to the earlier one.
   */
  #toCaptureSample(seconds: number, edge: "start" | "end"): number {
    const first = this.#runs[0];
    if (first === undefined) return 0;
    const sample = Math.min(Math.max(0, Math.round(seconds * this.#sampleRateHz)), this.#totalSamples);
    let chosen: Run = first;
    for (const run of this.#runs) {
      const inRun =
        edge === "start"
          ? sample >= run.providerStart && sample < run.providerStart + run.sampleCount
          : sample > run.providerStart && sample <= run.providerStart + run.sampleCount;
      if (inRun) {
        chosen = run;
        break;
      }
      if (run.providerStart <= sample) chosen = run;
    }
    const offset = Math.min(Math.max(0, sample - chosen.providerStart), chosen.sampleCount);
    return chosen.captureStart + offset;
  }
}
