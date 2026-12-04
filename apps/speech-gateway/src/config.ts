/**
 * Gateway configuration from environment variables (C-3, C-12). Validated once at startup;
 * an invalid value stops the process with a message that names the variable, never its value.
 */
import { MAX_GATEWAY_MESSAGE_BYTES } from "@accessibility/core/speech-protocol";
import { z } from "zod";
import { parseAccessCodeHash } from "./auth/access-code-hash";
import type { GrantPolicy } from "./auth/grant-store";
import { DEEPGRAM_DEFAULT_MODEL } from "./providers/deepgram/deepgram-provider";
import { Secret } from "./secret";

export type ProviderName = "fake" | "deepgram";

/** Deepgram settings; present only when `SPEECH_PROVIDER=deepgram`. */
export interface DeepgramSettings {
  /** Redacted when serialized or logged; only the adapter calls `reveal()`. */
  readonly apiKey: Secret;
  readonly model: string;
}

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
  /**
   * Time allowed between an accepted `stream.configure` and `stream.ready` (authorization, process
   * slot and provider open). Fixed, not read from the environment: it must stay above the Deepgram
   * open timeout (10 s) and below the Captions client's stream-ready wait (18 s), so each failure
   * is reported by the timer that knows its cause.
   */
  readonly openingTimeoutMs: number;
  /** Process-wide concurrent stream slots. Per-grant concurrency is `AccessConfig.grant`. */
  readonly maxConcurrentStreams: number;
}

/**
 * Access grants (Task 6). Secrets live only here and are never logged: `credentialSecret`
 * signs stream credentials, and `accessCodeHashes` are scrypt hashes, never the codes.
 */
export interface AccessConfig {
  /**
   * `grants`: streams need a credential from `POST /v1/session-credentials` (default).
   * `dev-allow-all`: development-only, set by `SPEECH_GATEWAY_DEV_ALLOW_ALL=true`; refused in production.
   */
  readonly mode: "grants" | "dev-allow-all";
  /** Explicit, quota-bound public demo grant; never enabled by default. */
  readonly publicDemo?: boolean;
  /** One grant per hash; produced by `pnpm --filter @accessibility/speech-gateway hash-code`. */
  readonly accessCodeHashes: readonly string[];
  /** HMAC key for stream credentials; null means a random key per process (development only). */
  readonly credentialSecret: string | null;
  readonly credentialTtlMs: number;
  /** Policy applied to every configured grant. */
  readonly grant: GrantPolicy;
  readonly exchangeAttemptsPerMinute: number;
  readonly exchangeBurst: number;
}

export interface GatewayConfig {
  readonly host: string;
  readonly port: number;
  readonly production: boolean;
  readonly provider: ProviderName;
  readonly deepgram: DeepgramSettings | null;
  /**
   * Allowed Chrome/Edge extension IDs. Empty means "any well-formed extension origin", which
   * is accepted only outside production.
   */
  readonly allowedExtensionIds: readonly string[];
  readonly limits: GatewayLimits;
  readonly access: AccessConfig;
  readonly tts: {
    readonly enabled: boolean;
    readonly maxRequestCharacters: number;
    readonly maxTotalCharacters: number;
    readonly maxRequestsPerMinute: number;
  };
}

export const DEFAULT_ACCESS: AccessConfig = {
  mode: "grants",
  publicDemo: false,
  accessCodeHashes: [],
  credentialSecret: null,
  credentialTtlMs: 30 * 60 * 1000,
  grant: { expiresAt: null, maxConcurrentStreams: 1, audioQuotaMs: 60 * 60 * 1000 },
  exchangeAttemptsPerMinute: 5,
  exchangeBurst: 5,
};

export const DEFAULT_LIMITS: GatewayLimits = {
  maxFrameBytes: 64 * 1024,
  maxTextBytes: 4 * 1024,
  minSampleRateHz: 8_000,
  maxSampleRateHz: 96_000,
  maxSessionMs: 30 * 60 * 1000,
  idleTimeoutMs: 15_000,
  configureTimeoutMs: 5_000,
  openingTimeoutMs: 12_000,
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
    SPEECH_PROVIDER: z.enum(["fake", "deepgram"]).default("fake"),
    // Validated for presence and shape only; issue messages never include the value.
    DEEPGRAM_API_KEY: z.string().regex(/^\S{20,512}$/, { message: "must be a Deepgram API key" }).optional(),
    DEEPGRAM_MODEL: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/).default(DEEPGRAM_DEFAULT_MODEL),
    SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER: z.enum(["true", "false"]).default("false"),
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
    SPEECH_GATEWAY_DEV_ALLOW_ALL: z.enum(["true", "false"]).default("false"),
    SPEECH_GATEWAY_PUBLIC_DEMO: z.enum(["true", "false"]).default("false"),
    SPEECH_GATEWAY_ACCESS_CODE_HASHES: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((hash) => hash.trim())
          .filter((hash) => hash.length > 0),
      )
      .refine((hashes) => hashes.every((hash) => parseAccessCodeHash(hash) !== null), {
        message: "must be comma-separated hashes produced by the hash-code script",
      })
      .refine((hashes) => new Set(hashes).size === hashes.length, { message: "must not repeat a hash" }),
    SPEECH_GATEWAY_CREDENTIAL_SECRET: z.string().min(32).optional(),
    SPEECH_GATEWAY_CREDENTIAL_TTL_SECONDS: positiveInt(DEFAULT_ACCESS.credentialTtlMs / 1000, 24 * 60 * 60),
    SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS: positiveInt(DEFAULT_ACCESS.grant.maxConcurrentStreams, 100),
    SPEECH_GATEWAY_GRANT_AUDIO_SECONDS: positiveInt(DEFAULT_ACCESS.grant.audioQuotaMs / 1000, 30 * 24 * 60 * 60),
    SPEECH_GATEWAY_GRANT_EXPIRES_AT: z.iso.datetime({ offset: true }).optional(),
    SPEECH_GATEWAY_EXCHANGE_ATTEMPTS_PER_MINUTE: positiveInt(DEFAULT_ACCESS.exchangeAttemptsPerMinute, 600),
    SPEECH_GATEWAY_TTS_ENABLED: z.enum(["true", "false"]).default("false"),
    SPEECH_GATEWAY_TTS_MAX_TOTAL_CHARACTERS: positiveInt(50_000, 1_000_000),
    SPEECH_GATEWAY_TTS_MAX_REQUESTS_PER_MINUTE: positiveInt(20, 120),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && env.SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS"],
        message: "is required when NODE_ENV=production",
      });
    }
    if (env.SPEECH_PROVIDER === "deepgram" && env.DEEPGRAM_API_KEY === undefined) {
      ctx.addIssue({ code: "custom", path: ["DEEPGRAM_API_KEY"], message: "is required when SPEECH_PROVIDER=deepgram" });
    }
    if (env.SPEECH_GATEWAY_TTS_ENABLED === "true" && (env.SPEECH_PROVIDER !== "deepgram" || env.DEEPGRAM_API_KEY === undefined)) {
      ctx.addIssue({ code: "custom", path: ["SPEECH_GATEWAY_TTS_ENABLED"], message: "requires the Deepgram provider and API key" });
    }
    if (env.NODE_ENV === "production") {
      if (env.SPEECH_PROVIDER === "fake" && env.SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER !== "true") {
        ctx.addIssue({
          code: "custom",
          path: ["SPEECH_PROVIDER"],
          message: "fake is not allowed when NODE_ENV=production unless SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER=true",
        });
      }
      if (env.SPEECH_GATEWAY_DEV_ALLOW_ALL === "true") {
        ctx.addIssue({ code: "custom", path: ["SPEECH_GATEWAY_DEV_ALLOW_ALL"], message: "is not allowed when NODE_ENV=production" });
      }
      if (env.SPEECH_GATEWAY_ACCESS_CODE_HASHES.length === 0 && env.SPEECH_GATEWAY_PUBLIC_DEMO !== "true") {
        ctx.addIssue({ code: "custom", path: ["SPEECH_GATEWAY_ACCESS_CODE_HASHES"], message: "is required when NODE_ENV=production" });
      }
      if (env.SPEECH_GATEWAY_CREDENTIAL_SECRET === undefined) {
        ctx.addIssue({ code: "custom", path: ["SPEECH_GATEWAY_CREDENTIAL_SECRET"], message: "is required when NODE_ENV=production" });
      }
    }
  });

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): GatewayConfig {
  // Empty strings (as in a copied .env.example) mean "use the default".
  // Hosted platforms such as Render provide PORT; an explicit gateway port still takes precedence.
  const gatewayPort = env.SPEECH_GATEWAY_PORT?.trim() || env.PORT?.trim();
  const source = gatewayPort === undefined ? env : { ...env, SPEECH_GATEWAY_PORT: gatewayPort };
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== ""));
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
    deepgram:
      value.SPEECH_PROVIDER === "deepgram" && value.DEEPGRAM_API_KEY !== undefined
        ? { apiKey: new Secret(value.DEEPGRAM_API_KEY), model: value.DEEPGRAM_MODEL }
        : null,
    allowedExtensionIds: value.SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS,
    limits: {
      ...DEFAULT_LIMITS,
      maxFrameBytes: value.SPEECH_GATEWAY_MAX_FRAME_BYTES,
      maxSessionMs: value.SPEECH_GATEWAY_MAX_SESSION_SECONDS * 1000,
      idleTimeoutMs: value.SPEECH_GATEWAY_IDLE_TIMEOUT_SECONDS * 1000,
      maxConcurrentStreams: value.SPEECH_GATEWAY_MAX_CONCURRENT_STREAMS,
    },
    access: {
      mode: value.SPEECH_GATEWAY_DEV_ALLOW_ALL === "true" ? "dev-allow-all" : "grants",
      publicDemo: value.SPEECH_GATEWAY_PUBLIC_DEMO === "true",
      accessCodeHashes: value.SPEECH_GATEWAY_ACCESS_CODE_HASHES,
      credentialSecret: value.SPEECH_GATEWAY_CREDENTIAL_SECRET ?? null,
      credentialTtlMs: value.SPEECH_GATEWAY_CREDENTIAL_TTL_SECONDS * 1000,
      grant: {
        expiresAt: value.SPEECH_GATEWAY_GRANT_EXPIRES_AT === undefined ? null : Date.parse(value.SPEECH_GATEWAY_GRANT_EXPIRES_AT),
        maxConcurrentStreams: value.SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS,
        audioQuotaMs: value.SPEECH_GATEWAY_GRANT_AUDIO_SECONDS * 1000,
      },
      exchangeAttemptsPerMinute: value.SPEECH_GATEWAY_EXCHANGE_ATTEMPTS_PER_MINUTE,
      exchangeBurst: DEFAULT_ACCESS.exchangeBurst,
    },
    tts: {
      enabled: value.SPEECH_GATEWAY_TTS_ENABLED === "true",
      maxRequestCharacters: 240,
      maxTotalCharacters: value.SPEECH_GATEWAY_TTS_MAX_TOTAL_CHARACTERS,
      maxRequestsPerMinute: value.SPEECH_GATEWAY_TTS_MAX_REQUESTS_PER_MINUTE,
    },
  };
}
