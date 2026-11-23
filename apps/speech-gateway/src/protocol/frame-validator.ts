/**
 * Audio frame pairing and ordering (C-5, C-12). Each `audio.frame` header must be followed by
 * exactly one binary message of `byteLength` bytes. Header `seq` must increase (gaps allowed
 * after client-side loss) and capture timing must not overlap an accepted frame.
 */
import { createSequenceGuard, type AudioFrameHeader, type GatewayEndReason } from "@accessibility/core/speech-protocol";

export type FrameVerdict =
  | { readonly ok: true; readonly header: AudioFrameHeader }
  | { readonly ok: false; readonly reason: GatewayEndReason };

export class AudioFrameValidator {
  readonly #maxFrameBytes: number;
  readonly #sequence = createSequenceGuard();
  #pending: AudioFrameHeader | null = null;
  #lastEndSample: number | null = null;

  constructor(maxFrameBytes: number) {
    this.#maxFrameBytes = maxFrameBytes;
  }

  /** Returns null when the header is accepted and now awaits its binary payload. */
  acceptHeader(header: AudioFrameHeader): GatewayEndReason | null {
    if (this.#pending !== null) return { code: "bad_sequence", message: "audio.frame header arrived before the previous frame's audio." };
    if (header.byteLength > this.#maxFrameBytes) {
      return { code: "frame_too_large", message: `Audio frames are limited to ${this.#maxFrameBytes} bytes.` };
    }
    if (this.#lastEndSample !== null && header.startSample < this.#lastEndSample) {
      return { code: "bad_sequence", message: "Audio capture timing overlaps an accepted frame." };
    }
    const rejection = this.#sequence.check(header.seq);
    if (rejection !== null) {
      return { code: "bad_sequence", message: rejection === "duplicate" ? "Duplicate audio seq." : "Out-of-order audio seq." };
    }
    this.#pending = header;
    return null;
  }

  acceptPayload(byteLength: number): FrameVerdict {
    if (byteLength > this.#maxFrameBytes) {
      return { ok: false, reason: { code: "frame_too_large", message: `Audio frames are limited to ${this.#maxFrameBytes} bytes.` } };
    }
    const header = this.#pending;
    if (header === null) return { ok: false, reason: { code: "bad_sequence", message: "Audio received without an audio.frame header." } };
    if (header.byteLength !== byteLength) {
      return { ok: false, reason: { code: "bad_sequence", message: "Audio size does not match its audio.frame header." } };
    }
    this.#pending = null;
    this.#lastEndSample = header.startSample + header.sampleCount;
    return { ok: true, header };
  }
}
