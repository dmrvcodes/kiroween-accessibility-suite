import { frameEndSeconds, frameStartSeconds, type Pcm16AudioFrame } from "./audio-frame";

export interface AudioGap {
  readonly reason: "buffer_overflow";
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly firstSeq: number;
  readonly lastSeq: number;
}

export interface AudioQueueLimits {
  readonly maxBytes: number;
  readonly maxDurationMs: number;
}

/**
 * FIFO queue for short connection/setup stalls. It owns only in-memory PCM buffers and drops
 * oldest frames first when either byte or time capacity is exceeded. Dropped buffers are zeroed
 * before their references are released; callers receive timing-only gap records.
 */
export class BoundedAudioQueue {
  readonly #limits: AudioQueueLimits;
  readonly #frames: Pcm16AudioFrame[] = [];
  #bytes = 0;
  #durationMs = 0;

  constructor(limits: AudioQueueLimits) {
    if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes <= 0) {
      throw new RangeError("maxBytes must be a positive integer");
    }
    if (!Number.isFinite(limits.maxDurationMs) || limits.maxDurationMs <= 0) {
      throw new RangeError("maxDurationMs must be positive");
    }
    this.#limits = limits;
  }

  get size(): number {
    return this.#frames.length;
  }

  get byteLength(): number {
    return this.#bytes;
  }

  enqueue(frame: Pcm16AudioFrame): readonly AudioGap[] {
    this.#frames.push(frame);
    this.#bytes += frame.pcm.byteLength;
    this.#durationMs += durationMs(frame);

    const dropped: Pcm16AudioFrame[] = [];
    while (this.#bytes > this.#limits.maxBytes || this.#durationMs > this.#limits.maxDurationMs) {
      const oldest = this.#frames.shift();
      if (oldest === undefined) break;
      this.#bytes -= oldest.pcm.byteLength;
      this.#durationMs -= durationMs(oldest);
      dropped.push(oldest);
    }

    const gaps = coalesceGaps(dropped);
    for (const frameToRelease of dropped) zero(frameToRelease.pcm);
    return gaps;
  }

  drain(): readonly Pcm16AudioFrame[] {
    const drained = this.#frames.splice(0);
    this.#bytes = 0;
    this.#durationMs = 0;
    return drained;
  }

  clear(): void {
    for (const frame of this.#frames) zero(frame.pcm);
    this.#frames.length = 0;
    this.#bytes = 0;
    this.#durationMs = 0;
  }
}

function durationMs(frame: Pcm16AudioFrame): number {
  return (frame.sampleCount / frame.sampleRateHz) * 1000;
}

function coalesceGaps(frames: readonly Pcm16AudioFrame[]): readonly AudioGap[] {
  const gaps: AudioGap[] = [];
  for (const frame of frames) {
    const previous = gaps.at(-1);
    const startSeconds = frameStartSeconds(frame);
    const endSeconds = frameEndSeconds(frame);
    const contiguous = previous !== undefined && Math.abs(previous.endSeconds - startSeconds) < 1e-9;
    if (previous !== undefined && previous.lastSeq + 1 === frame.seq && contiguous) {
      gaps[gaps.length - 1] = { ...previous, endSeconds, lastSeq: frame.seq };
    } else {
      gaps.push({ reason: "buffer_overflow", startSeconds, endSeconds, firstSeq: frame.seq, lastSeq: frame.seq });
    }
  }
  return gaps;
}

function zero(buffer: ArrayBuffer): void {
  new Uint8Array(buffer).fill(0);
}
