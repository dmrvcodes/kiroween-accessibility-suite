import { describe, expect, it } from "vitest";
import { floatSampleToPcm16 } from "../src/audio/pcm16";

describe("floatSampleToPcm16", () => {
  it("saturates and maps Web Audio float samples to signed PCM16", () => {
    expect(floatSampleToPcm16(-2)).toBe(-32_768);
    expect(floatSampleToPcm16(-1)).toBe(-32_768);
    expect(floatSampleToPcm16(-0.5)).toBe(-16_384);
    expect(floatSampleToPcm16(0)).toBe(0);
    expect(floatSampleToPcm16(0.5)).toBe(16_384);
    expect(floatSampleToPcm16(1)).toBe(32_767);
    expect(floatSampleToPcm16(2)).toBe(32_767);
    expect(floatSampleToPcm16(Number.NaN)).toBe(0);
  });
});
