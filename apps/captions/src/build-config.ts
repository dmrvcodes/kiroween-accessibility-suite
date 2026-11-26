/** Build-time settings shared by the WXT manifest and extension runtime. */
export interface CaptionsBuildConfigInput {
  readonly mode: string;
  readonly gatewayBaseUrl?: string;
  readonly demoMediaOrigin?: string;
  readonly speechProvider?: string;
}

export interface CaptionsBuildConfig {
  readonly gatewayBaseUrl: string;
  readonly gatewayHostPermission: string;
  readonly demoMediaOrigins: readonly string[];
  readonly speechProvider: "fake" | "deepgram";
}

export class CaptionsBuildConfigError extends Error {
  override readonly name = "CaptionsBuildConfigError";
}

const DEFAULT_GATEWAY_BASE_URL = "http://127.0.0.1:8787";
const DEFAULT_DEMO_MEDIA_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"] as const;
/** Stable identity for direct-install hosted staging/judge builds; the public key is not a secret. */
export const JUDGING_EXTENSION_ID = "glhfgejoljbmglaffgpjhgkpgpmenimc";
export const JUDGING_EXTENSION_PUBLIC_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsHy+2/TwEkcb2vyiPCK/VcU+m25YdWW73YWVUuwMSRmN0Gth7YXszWgVe2S3MP8kdjzBVNhe06LryqOapy1QA6IwJEuYCYGawK/Px3ry5TflcOfqabSsBalG3kxbpVcxUQLrzWGZfgWCsNybNA+eMvB75GViPIVbxvzzDKmzYYvtE+fQnBQVG1Gr3B6gOFi9EYBBNGP6PzbL872yiF+ZzfSG55++I8TmlTroR0NTxEiFTdr96Oag1lIKtWPFNmPpGRR+JO6rYIRJA81T05LGjwaHH+XjsifgzAsL/mWmNZve76VciSZvo4/oRas4AOsbheZHSlKF4/fxuocskAEo3QIDAQAB";

export function resolveCaptionsBuildConfig(input: CaptionsBuildConfigInput): CaptionsBuildConfig {
  const stagingBuild = input.mode === "staging";
  const judgeBuild = input.mode === "judge";
  const hostedBuild = stagingBuild || judgeBuild;
  const gatewayBaseUrl = resolveOrigin(
    input.gatewayBaseUrl,
    DEFAULT_GATEWAY_BASE_URL,
    "WXT_GATEWAY_BASE_URL",
    input.mode,
    hostedBuild,
  );
  const demoOrigin = resolveOrigin(
    input.demoMediaOrigin,
    DEFAULT_DEMO_MEDIA_ORIGINS[0],
    "WXT_DEMO_MEDIA_ORIGIN",
    input.mode,
    hostedBuild,
  );
  const provider = resolveSpeechProvider(input.speechProvider, judgeBuild);
  const gatewayUrl = new URL(gatewayBaseUrl);

  return {
    gatewayBaseUrl,
    gatewayHostPermission: `${gatewayUrl.origin}/*`,
    demoMediaOrigins: hostedBuild
      ? [demoOrigin]
      : [...new Set([demoOrigin, ...DEFAULT_DEMO_MEDIA_ORIGINS])],
    speechProvider: provider,
  };
}

function resolveOrigin(
  configuredValue: string | undefined,
  fallback: string,
  variableName: string,
  mode: string,
  required: boolean,
): string {
  const value = configuredValue?.trim();
  if (!value) {
    if (required) throw new CaptionsBuildConfigError(`${variableName} is required for a hosted build.`);
    return fallback;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CaptionsBuildConfigError(`${variableName} must be an absolute origin URL.`);
  }

  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new CaptionsBuildConfigError(`${variableName} must contain only an origin, without credentials, path, query, or fragment.`);
  }

  if (url.protocol === "https:") return url.origin;

  const isLoopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!required && mode !== "judge" && url.protocol === "http:" && isLoopback) return url.origin;

  throw new CaptionsBuildConfigError(
    `${variableName} must use HTTPS; HTTP is allowed only for the local development origins.`,
  );
}

function resolveSpeechProvider(value: string | undefined, judgeBuild: boolean): "fake" | "deepgram" {
  const provider = value?.trim() || (judgeBuild ? "deepgram" : "fake");
  if (provider !== "fake" && provider !== "deepgram") {
    throw new CaptionsBuildConfigError("WXT_SPEECH_PROVIDER must be either fake or deepgram.");
  }
  if (judgeBuild && provider !== "deepgram") {
    throw new CaptionsBuildConfigError("A judge build must be configured for live Deepgram transcription.");
  }
  return provider;
}

