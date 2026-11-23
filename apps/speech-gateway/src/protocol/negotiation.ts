/**
 * `stream.configure` negotiation (C-3). Conforming clients are validated with the shared
 * schema; a non-conforming configuration is classified so the client gets a precise typed
 * reason (`unsupported_encoding`, `unsupported_sample_rate`, …) instead of a generic one.
 */
import {
  PCM16_CHANNELS,
  PCM16_ENCODING,
  parseMessage,
  streamConfigureMessageSchema,
  type GatewayEndReason,
  type StreamConfigureMessage,
} from "@accessibility/core/speech-protocol";
import type { GatewayLimits } from "../config";

export type Negotiation =
  | { readonly ok: true; readonly config: StreamConfigureMessage }
  | { readonly ok: false; readonly reason: GatewayEndReason };

const reject = (code: GatewayEndReason["code"], message: string): Negotiation => ({ ok: false, reason: { code, message } });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function negotiateConfigure(
  raw: unknown,
  limits: Pick<GatewayLimits, "minSampleRateHz" | "maxSampleRateHz">,
): Negotiation {
  const parsed = parseMessage(streamConfigureMessageSchema, raw);
  if (!parsed.ok && parsed.rejection === "unsupported_version") {
    return reject("unsupported_version", "Only protocol version 1 is supported.");
  }
  if (!isRecord(raw)) return reject("malformed_message", "stream.configure is not an object.");
  if (raw["encoding"] !== PCM16_ENCODING || raw["channels"] !== PCM16_CHANNELS) {
    return reject("unsupported_encoding", `Only ${PCM16_ENCODING} mono audio is supported.`);
  }
  const rate = raw["sampleRateHz"];
  if (
    typeof rate !== "number" ||
    !Number.isInteger(rate) ||
    rate < limits.minSampleRateHz ||
    rate > limits.maxSampleRateHz
  ) {
    return reject(
      "unsupported_sample_rate",
      `Sample rate must be an integer from ${limits.minSampleRateHz} to ${limits.maxSampleRateHz} Hz.`,
    );
  }
  if (!parsed.ok) return reject("invalid_configuration", `Invalid stream.configure (${parsed.detail}).`);
  return { ok: true, config: parsed.value };
}
