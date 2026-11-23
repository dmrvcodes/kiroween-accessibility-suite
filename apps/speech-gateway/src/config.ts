/**
 * Gateway configuration from environment variables (C-3, C-12). Validated once at startup;
 * an invalid value stops the process with a message that names the variable, never its value.
 */
import { MAX_GATEWAY_MESSAGE_BYTES } from "@accessibility/core/speech-protocol";
import { z } from "zod";

export type ProviderName = "fake";

export interface GatewayLimits {
  /** Largest accepted PCM payload per `audio.frame`; at most the protocol maximum. */
  readonly maxFrameBytes: number;
  /** Largest accepted text message (configure, header, end). */
  readonly maxTextBytes: number;
  readonly minSampleRateHz: number;
  readonly maxSampleRateHz: number;
  /** Wall-clock and received-audio limit per stream, measured from `stream.ready`. */
  readonly maxSessionMs: number;
  /** A stream with no client message for this long is ended. */
  readonly idleTimeoutMs: number;
  /** Time allowed between socket open and a valid `stream.configure`. */
  readonly configureTimeoutMs: number;
  /** Process-wide concurrent stream slots. Per-grant concurrency is Task 6. */
  readonly maxConcurrentStreams: number;
}

export interface GatewayConfig {
  readonly host: string;
  readonly port: number;
  readonly production: boolean;
  readonly provider: ProviderName;
  /**
   * Allowed Chrome/Edge extension IDs. Empty means "any well-formed extension origin", which
   * is accepted only outside production.
   */
  readonly allowedExtensionIds: readonly string[];
  readonly limits: GatewayLimits;
}

export const DEFAULT_LIMITS: GatewayLimits = {
  maxFrameBytes: 64 * 1024,
  maxTextBytes: 4 * 1024,
  minSampleRateHz: 8_000,
  maxSampleRateHz: 96_000,
  maxSessionMs: 30 * 60 * 1000,
  idleTimeoutMs: 15_000,
  configureTimeoutMs: 5_000,
  maxConcurrentStreams: 4,
};

/** Chrome extension IDs are 32 characters a–p. */
export const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

const positiveInt = (fallback: number, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().positive().max(max).default(fallback);

const envSchema = z
  .object({
    NODE_ENV: z.string().optional(),
    SPEECH_GATEWAY_HOST: z.string().min(1).default("127.0.0.1"),
    SPEECH_GATEWAY_PORT: z.coerce.number().int().min(0).max(65_535).default(8787),
    SPEECH_PROVIDER: z.enum(["fake"]).default("fake"),
    SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      )
      .pipe(z.array(z.string().regex(EXTENSION_ID_PATTERN))),
    SPEECH_GATEWAY_MAX_FRAME_BYTES: positiveInt(DEFAULT_LIMITS.maxFrameBytes, MAX_GATEWAY_MESSAGE_BYTES),
    SPEECH_GATEWAY_MAX_SESSION_SECONDS: positiveInt(DEFAULT_LIMITS.maxSessionMs / 1000, 24 * 60 * 60),
    SPEECH_GATEWAY_IDLE_TIMEOUT_SECONDS: positiveInt(DEFAULT_LIMITS.idleTimeoutMs / 1000, 600),
    SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS: positiveInt(DEFAULT_LIMITS.maxConcurrentStreams, 1_000),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && env.SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS"],
        message: "is required when NODE_ENV=production",
      });
    }
  });

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): GatewayConfig {
  // Empty strings (as in a copied .env.example) mean "use the default".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value !== ""));
  const parsed = envSchema.safeParse(present);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid speech gateway configuration (${detail}).`);
  }
  const value = parsed.data;
  return {
    host: value.SPEECH_GATEWAY_HOST,
    port: value.SPEECH_GATEWAY_PORT,
    production: value.NODE_ENV === "production",
    provider: value.SPEECH_PROVIDER,
    allowedExtensionIds: value.SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS,
    limits: {
      ...DEFAULT_LIMITS,
      maxFrameBytes: value.SPEECH_GATEWAY_MAX_FRAME_BYTES,
      maxSessionMs: value.SPEECH_GATEWAY_MAX_SESSION_SECONDS * 1000,
      idleTimeoutMs: value.SPEECH_GATEWAY_IDLE_TIMEOUT_SECONDS * 1000,
      maxConcurrentStreams: value.SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS,
    },
  };
}
