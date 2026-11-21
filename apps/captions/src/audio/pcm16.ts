/** Converts one Web Audio float sample to signed 16-bit PCM with saturation. */
export function floatSampleToPcm16(sample: number): number {
  const finite = Number.isFinite(sample) ? sample : 0;
  const clamped = Math.max(-1, Math.min(1, finite));
  return Math.round(clamped < 0 ? clamped * 32_768 : clamped * 32_767);
}
