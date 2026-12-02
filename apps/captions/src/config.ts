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

/**
 * How long one gateway stream may take from socket creation to `stream.ready` (C-5, design
 * "Stream startup deadlines"). Timer contract: Deepgram open 10 s < gateway opening deadline
 * 12 s < this 18 s wait. It must exceed the gateway's 12 s opening deadline so the gateway's typed
 * `provider_unavailable` reaches the user instead of a generic local `ready_timeout`; the 6 s
 * margin covers connection setup, TLS and the configure round trip. It also stays below Chrome's
 * 30 s service-worker idle timeout, because the offscreen heartbeat starts only after ready.
 * Fixed in code, not configurable, so a build cannot break the timer order.
 */
export const GATEWAY_READY_TIMEOUT_MS = 18_000;
export const CREDENTIAL_EXCHANGE_TIMEOUT_MS = 10_000;
/** Below Chrome's 30 s service-worker idle timeout. */
export const HEARTBEAT_MS = 20_000;
/** About five seconds at 48 kHz PCM16 mono, also bounded independently by time. */
export const AUDIO_QUEUE_MAX_BYTES = 512 * 1024;
export const AUDIO_QUEUE_MAX_DURATION_MS = 5_000;

/**
 * Bounded reconnect after a lost gateway stream (Task 10, C-5): at most 4 attempts with
 * equal-jitter exponential backoff (0.25-0.5 s, 0.5-1 s, 1-2 s, 2-4 s), all started within 30 s
 * of the loss. At the deadline a pending attempt is aborted and no new attempt starts. Audio
 * replay is limited to the audio queue bound above; a longer deadline makes a `connection_lost`
 * gap longer, not less exact.
 *
 * Relation to `GATEWAY_READY_TIMEOUT_MS` (Task 15.b): each attempt may wait up to 18 s for
 * `stream.ready`, so one full wait fits after the first backoff and a second attempt still starts
 * with at least 10 s left. Four full waits (about 76-80 s) do not fit: fast failures (refused or
 * closed sockets) are bounded by the attempt count, slow ones by this deadline. The deadline was
 * 20 s before the ready wait grew from 5 s; that would have left a second attempt about 0.5 s.
 */
export const RECONNECT_MAX_ATTEMPTS = 4;
export const RECONNECT_BASE_DELAY_MS = 500;
export const RECONNECT_MAX_DELAY_MS = 4_000;
export const RECONNECT_DEADLINE_MS = 30_000;
