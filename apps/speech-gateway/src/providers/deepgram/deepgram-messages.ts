/**
 * Validation of Deepgram live-streaming (`/v1/listen`) server messages. Only the fields the
 * adapter uses are validated; everything else is stripped and never leaves this module.
 *
 * Source: the AsyncAPI specification at
 * https://developers.deepgram.com/reference/speech-to-text/listen-streaming
 * (`ListenV1Results`, `ListenV1Metadata`, `ListenV1UtteranceEnd`, `ListenV1SpeechStarted`,
 * `ListenV1Error`).
 */
import { z } from "zod";

const seconds = z.number().finite().nonnegative();

const resultsSchema = z.object({
  type: z.literal("Results"),
  start: seconds,
  duration: seconds,
  is_final: z.boolean().optional(),
  speech_final: z.boolean().optional(),
  channel: z.object({
    alternatives: z.array(z.object({ transcript: z.string() })),
  }),
});

const metadataSchema = z.object({ type: z.literal("Metadata") });
const utteranceEndSchema = z.object({ type: z.literal("UtteranceEnd"), last_word_end: z.number().finite() });
const speechStartedSchema = z.object({ type: z.literal("SpeechStarted") });
const errorSchema = z.object({ type: z.literal("Error") });

export type DeepgramMessage =
  | {
      readonly kind: "results";
      readonly isFinal: boolean;
      readonly transcript: string;
      readonly startSeconds: number;
      readonly endSeconds: number;
    }
  | { readonly kind: "metadata" }
  | { readonly kind: "utterance_end" }
  | { readonly kind: "speech_started" }
  | { readonly kind: "error" }
  /** A message type this adapter does not use (e.g. a future addition). Ignored safely. */
  | { readonly kind: "unknown" }
  /** Not JSON, not an object with a string `type`, or a known type with an invalid shape. */
  | { readonly kind: "malformed" };

export function parseDeepgramMessage(text: string): DeepgramMessage {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The syntax error message can echo provider payload; it is not kept.
    return { kind: "malformed" };
  }
  if (typeof json !== "object" || json === null || !("type" in json) || typeof json.type !== "string") {
    return { kind: "malformed" };
  }
  switch (json.type) {
    case "Results": {
      const parsed = resultsSchema.safeParse(json);
      if (!parsed.success) return { kind: "malformed" };
      const { start, duration, is_final, channel } = parsed.data;
      return {
        kind: "results",
        isFinal: is_final === true,
        transcript: (channel.alternatives[0]?.transcript ?? "").trim(),
        startSeconds: start,
        endSeconds: start + duration,
      };
    }
    case "Metadata":
      return metadataSchema.safeParse(json).success ? { kind: "metadata" } : { kind: "malformed" };
    case "UtteranceEnd":
      return utteranceEndSchema.safeParse(json).success ? { kind: "utterance_end" } : { kind: "malformed" };
    case "SpeechStarted":
      return speechStartedSchema.safeParse(json).success ? { kind: "speech_started" } : { kind: "malformed" };
    case "Error":
      return errorSchema.safeParse(json).success ? { kind: "error" } : { kind: "malformed" };
    default:
      return { kind: "unknown" };
  }
}

/** Client control messages (text frames). */
export const KEEP_ALIVE_MESSAGE = JSON.stringify({ type: "KeepAlive" });
export const CLOSE_STREAM_MESSAGE = JSON.stringify({ type: "CloseStream" });
