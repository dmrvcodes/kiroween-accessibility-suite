/**
 * Public, build-time endpoint settings. WXT replaces these values in the extension bundle; never
 * put provider credentials or access-code hashes in a WXT-prefixed variable.
 */
import { CREDENTIAL_EXCHANGE_PATH, GATEWAY_STREAM_PATH } from "@accessibility/core/speech-protocol";
import { resolveCaptionsBuildConfig } from "./build-config";

const buildConfig = resolveCaptionsBuildConfig({
  mode: import.meta.env.MODE,
  gatewayBaseUrl: import.meta.env.WXT_GATEWAY_BASE_URL,
  demoMediaOrigin: import.meta.env.WXT_DEMO_MEDIA_ORIGIN,
  speechProvider: import.meta.env.WXT_SPEECH_PROVIDER,
});

export const GATEWAY_BASE_URL = buildConfig.gatewayBaseUrl;
export const GATEWAY_CREDENTIALS_URL = new URL(CREDENTIAL_EXCHANGE_PATH, GATEWAY_BASE_URL).href;
export const GATEWAY_STREAM_URL = gatewayStreamUrl(GATEWAY_BASE_URL);
export const GATEWAY_HOST_PERMISSION = buildConfig.gatewayHostPermission;
export const DEMO_MEDIA_ORIGINS = buildConfig.demoMediaOrigins;
export const CAPTIONS_SPEECH_PROVIDER = buildConfig.speechProvider;

export function gatewayStreamUrl(baseUrl: string): string {
  const url = new URL(GATEWAY_STREAM_PATH, baseUrl);
  if (url.protocol === "https:") url.protocol = "wss:";
  else if (url.protocol === "http:") url.protocol = "ws:";
  else throw new RangeError("The gateway URL must use http: or https:.");
  return url.href;
}

export const GATEWAY_READY_TIMEOUT_MS = 5000;
export const CREDENTIAL_EXCHANGE_TIMEOUT_MS = 10_000;
/** Below Chrome's 30 s service-worker idle timeout. */
export const HEARTBEAT_MS = 20_000;
/** About five seconds at 48 kHz PCM16 mono, also bounded independently by time. */
export const AUDIO_QUEUE_MAX_BYTES = 512 * 1024;
export const AUDIO_QUEUE_MAX_DURATION_MS = 5_000;

/**
 * Bounded reconnect after a lost gateway stream (Task 10, C-5): at most 4 attempts with
 * equal-jitter exponential backoff (0.25-0.5 s, 0.5-1 s, 1-2 s, 2-4 s), all started within 20 s
 * of the loss. Audio replay is limited to the audio queue bound above.
 */
export const RECONNECT_MAX_ATTEMPTS = 4;
export const RECONNECT_BASE_DELAY_MS = 500;
export const RECONNECT_MAX_DELAY_MS = 4_000;
export const RECONNECT_DEADLINE_MS = 20_000;
