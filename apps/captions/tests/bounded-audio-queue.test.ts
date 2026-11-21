import { describe, expect, it } from "vitest";
import { BoundedAudioQueue } from "../src/audio/bounded-audio-queue";
import type { Pcm16AudioFrame } from "../src/audio/audio-frame";

function frame(seq: number, startSample = seq * 160, sampleCount = 160, sampleRateHz = 16_000): Pcm16AudioFrame {
  const pcm = new ArrayBuffer(sampleCount * 2);
  new Uint8Array(pcm).fill(seq + 1);
  return { type: "pcm16.frame", seq, startSample, sampleCount, sampleRateHz, pcm };
}

describe("BoundedAudioQueue (C-5, C-7, C-12)", () => {
  it("preserves FIFO order while under both limits", () => {
    const queue = new BoundedAudioQueue({ maxBytes: 2_000, maxDurationMs: 100 });
    const frames = [frame(0), frame(1), frame(2)];
    for (const value of frames) expect(queue.enqueue(value)).toEqual([]);
    expect(queue.size).toBe(3);
    expect(queue.byteLength).toBe(960);
    expect(queue.drain()).toEqual(frames);
    expect(queue.size).toBe(0);
  });

  it("drops the oldest whole frames, emits a coalesced timed gap, and zeroes dropped PCM", () => {
    const queue = new BoundedAudioQueue({ maxBytes: 640, maxDurationMs: 1_000 });
    const first = frame(0);
    const second = frame(1);
    const third = frame(2);
    queue.enqueue(first);
    queue.enqueue(second);
    const gaps = queue.enqueue(third);

    expect(gaps).toEqual([
      { reason: "buffer_overflow", startSeconds: 0, endSeconds: 0.01, firstSeq: 0, lastSeq: 0 },
    ]);
    expect([...new Uint8Array(first.pcm)]).toEqual(new Array(320).fill(0));
    expect(queue.drain().map((value) => value.seq)).toEqual([1, 2]);
  });

  it("also bounds by capture duration and clears retained PCM", () => {
    const queue = new BoundedAudioQueue({ maxBytes: 100_000, maxDurationMs: 15 });
    const first = frame(0);
    const second = frame(1);
    expect(queue.enqueue(first)).toEqual([]);
    expect(queue.enqueue(second)).toEqual([
      { reason: "buffer_overflow", startSeconds: 0, endSeconds: 0.01, firstSeq: 0, lastSeq: 0 },
    ]);
    queue.clear();
    expect([...new Uint8Array(second.pcm)]).toEqual(new Array(320).fill(0));
    expect(queue.byteLength).toBe(0);
  });

  it("rejects invalid limits", () => {
    expect(() => new BoundedAudioQueue({ maxBytes: 0, maxDurationMs: 100 })).toThrow(RangeError);
    expect(() => new BoundedAudioQueue({ maxBytes: 100, maxDurationMs: Number.NaN })).toThrow(RangeError);
  });
});
