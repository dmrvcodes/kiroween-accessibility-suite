import { describe, expect, it } from "vitest";
import { parsePcm16AudioFrame } from "../src/audio/audio-frame";

describe("parsePcm16AudioFrame", () => {
  it("accepts a valid transferred frame", () => {
    const frame = { type: "pcm16.frame", seq: 0, startSample: 0, sampleCount: 160, sampleRateHz: 16_000, pcm: new ArrayBuffer(320) };
    expect(parsePcm16AudioFrame(frame)).toEqual({ ok: true, value: frame });
  });

  it("rejects malformed timing, sequence, sample rate and byte length", () => {
    const base = { type: "pcm16.frame", seq: 0, startSample: 0, sampleCount: 160, sampleRateHz: 16_000, pcm: new ArrayBuffer(320) };
    expect(parsePcm16AudioFrame({ ...base, seq: -1 }).ok).toBe(false);
    expect(parsePcm16AudioFrame({ ...base, startSample: 0.5 }).ok).toBe(false);
    expect(parsePcm16AudioFrame({ ...base, sampleRateHz: 0 }).ok).toBe(false);
    expect(parsePcm16AudioFrame({ ...base, pcm: new ArrayBuffer(2) }).ok).toBe(false);
    expect(parsePcm16AudioFrame({ ...base, pcm: new Uint8Array(320) }).ok).toBe(false);
  });
});
