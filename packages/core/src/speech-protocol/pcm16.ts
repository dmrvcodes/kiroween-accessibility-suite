/** PCM transport values shared by the Captions AudioWorklet, client queue and speech gateway (C-2, C-5, C-12). */
export const PCM16_ENCODING = "pcm_s16le" as const;
export const PCM16_CHANNELS = 1 as const;
export const PCM16_BYTES_PER_SAMPLE = 2 as const;

export interface Pcm16Format {
  readonly encoding: typeof PCM16_ENCODING;
  readonly sampleRateHz: number;
  readonly channels: typeof PCM16_CHANNELS;
}
