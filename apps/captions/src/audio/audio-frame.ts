/** PCM transport values shared by the AudioWorklet, queue and gateway client (C-2, C-5, C-12). */

export const PCM16_ENCODING = "pcm_s16le" as const;
export const PCM16_CHANNELS = 1 as const;
export const PCM16_BYTES_PER_SAMPLE = 2 as const;

export interface Pcm16Format {
  readonly encoding: typeof PCM16_ENCODING;
  readonly sampleRateHz: number;
  readonly channels: typeof PCM16_CHANNELS;
}

/** Relative capture timing is integer sample based, avoiding floating-point clock drift. */
export interface Pcm16AudioFrame {
  readonly type: "pcm16.frame";
  readonly seq: number;
  readonly startSample: number;
  readonly sampleCount: number;
  readonly sampleRateHz: number;
  readonly pcm: ArrayBuffer;
}

export type Pcm16FrameParseResult =
  | { readonly ok: true; readonly value: Pcm16AudioFrame }
  | { readonly ok: false; readonly reason: string };

/** Validates the untrusted message received from the AudioWorklet port. */
export function parsePcm16AudioFrame(raw: unknown): Pcm16FrameParseResult {
  if (typeof raw !== "object" || raw === null) return invalid("message is not an object");
  const value = raw as Record<string, unknown>;
  if (value["type"] !== "pcm16.frame") return invalid("unsupported message type");
  if (!isNonNegativeInteger(value["seq"])) return invalid("seq is invalid");
  if (!isNonNegativeInteger(value["startSample"])) return invalid("startSample is invalid");
  if (!isPositiveInteger(value["sampleCount"])) return invalid("sampleCount is invalid");
  if (!isPositiveInteger(value["sampleRateHz"]) || value["sampleRateHz"] > 384_000) {
    return invalid("sampleRateHz is invalid");
  }
  if (!(value["pcm"] instanceof ArrayBuffer)) return invalid("pcm is not an ArrayBuffer");
  if (value["pcm"].byteLength !== value["sampleCount"] * PCM16_BYTES_PER_SAMPLE) {
    return invalid("pcm length does not match sampleCount");
  }

  return {
    ok: true,
    value: {
      type: "pcm16.frame",
      seq: value["seq"],
      startSample: value["startSample"],
      sampleCount: value["sampleCount"],
      sampleRateHz: value["sampleRateHz"],
      pcm: value["pcm"],
    },
  };
}

export function frameStartSeconds(frame: Pcm16AudioFrame): number {
  return frame.startSample / frame.sampleRateHz;
}

export function frameEndSeconds(frame: Pcm16AudioFrame): number {
  return (frame.startSample + frame.sampleCount) / frame.sampleRateHz;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function invalid(reason: string): Pcm16FrameParseResult {
  return { ok: false, reason };
}
