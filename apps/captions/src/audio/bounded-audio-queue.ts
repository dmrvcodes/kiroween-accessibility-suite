import { frameEndSeconds, frameStartSeconds, type Pcm16AudioFrame } from "./audio-frame";

export type AudioGapReason = "buffer_overflow" | "connection_lost";

/**
 * Capture range of audio that will never reach the gateway. `firstSeq`/`lastSeq` are present when
 * the gap is made of known dropped frames; a reconnect gap for delivered-but-unconfirmed audio
 * whose frames already left the replay window has a range only.
 */
export interface AudioGap {
  readonly reason: AudioGapReason;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly firstSeq?: number | undefined;
  readonly lastSeq?: number | undefined;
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

  /** Capture range covered by the queued frames, or null when empty. */
  get rangeSeconds(): { readonly startSeconds: number; readonly endSeconds: number } | null {
    const first = this.#frames[0];
    const last = this.#frames.at(-1);
    if (first === undefined || last === undefined) return null;
    return { startSeconds: frameStartSeconds(first), endSeconds: frameEndSeconds(last) };
  }

  enqueue(frame: Pcm16AudioFrame, reason: AudioGapReason = "buffer_overflow"): readonly AudioGap[] {
    this.#frames.push(frame);
    this.#add(frame);
    return this.#enforceLimits(reason);
  }

  /**
   * Puts older frames (in capture order, all before the queued ones) back at the head, e.g. sent
   * but unconfirmed frames after a lost connection. Limits then drop the oldest first.
   */
  prepend(frames: readonly Pcm16AudioFrame[], reason: AudioGapReason): readonly AudioGap[] {
    this.#frames.unshift(...frames);
    for (const frame of frames) this.#add(frame);
    return this.#enforceLimits(reason);
  }

  /** Removes and returns the oldest frame. The caller owns its buffer afterwards. */
  shift(): Pcm16AudioFrame | undefined {
    const frame = this.#frames.shift();
    if (frame !== undefined) this.#remove(frame);
    return frame;
  }

  /** Zeroes and drops every frame that ends at or before `seconds` (confirmed, never replayed). */
  discardThrough(seconds: number): void {
    while (this.#frames.length > 0 && frameEndSeconds(this.#frames[0] as Pcm16AudioFrame) <= seconds) {
      const frame = this.#frames.shift() as Pcm16AudioFrame;
      this.#remove(frame);
      zero(frame.pcm);
    }
  }

  #add(frame: Pcm16AudioFrame): void {
    this.#bytes += frame.pcm.byteLength;
    this.#durationMs += durationMs(frame);
  }

  #remove(frame: Pcm16AudioFrame): void {
    this.#bytes -= frame.pcm.byteLength;
    this.#durationMs -= durationMs(frame);
    if (this.#frames.length === 0) {
      this.#bytes = 0;
      this.#durationMs = 0;
    }
  }

  #enforceLimits(reason: AudioGapReason): readonly AudioGap[] {
    const dropped: Pcm16AudioFrame[] = [];
    while (this.#bytes > this.#limits.maxBytes || this.#durationMs > this.#limits.maxDurationMs) {
      const oldest = this.#frames.shift();
      if (oldest === undefined) break;
      this.#bytes -= oldest.pcm.byteLength;
      this.#durationMs -= durationMs(oldest);
      dropped.push(oldest);
    }

    const gaps = coalesceGaps(dropped, reason);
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

function coalesceGaps(frames: readonly Pcm16AudioFrame[], reason: AudioGapReason): readonly AudioGap[] {
  const gaps: AudioGap[] = [];
  for (const frame of frames) {
    const previous = gaps.at(-1);
    const startSeconds = frameStartSeconds(frame);
    const endSeconds = frameEndSeconds(frame);
    const contiguous = previous !== undefined && Math.abs(previous.endSeconds - startSeconds) < 1e-9;
    if (previous !== undefined && previous.lastSeq !== undefined && previous.lastSeq + 1 === frame.seq && contiguous) {
      gaps[gaps.length - 1] = { ...previous, endSeconds, lastSeq: frame.seq };
    } else {
      gaps.push({ reason, startSeconds, endSeconds, firstSeq: frame.seq, lastSeq: frame.seq });
    }
  }
  return gaps;
}

function zero(buffer: ArrayBuffer): void {
  new Uint8Array(buffer).fill(0);
}
