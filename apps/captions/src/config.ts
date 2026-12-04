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

/** The gateway's liveness route. `@accessibility/core/speech-protocol` has no shared constant for it. */
export const GATEWAY_HEALTH_PATH = "/health";

export const GATEWAY_BASE_URL = buildConfig.gatewayBaseUrl;
export const GATEWAY_CREDENTIALS_URL = new URL(CREDENTIAL_EXCHANGE_PATH, GATEWAY_BASE_URL).href;
export const GATEWAY_HEALTH_URL = new URL(GATEWAY_HEALTH_PATH, GATEWAY_BASE_URL).href;
export const GATEWAY_STREAM_URL = gatewayStreamUrl(GATEWAY_BASE_URL);
export const GATEWAY_HOST_PERMISSION = buildConfig.gatewayHostPermission;
export const DEMO_MEDIA_ORIGINS = buildConfig.demoMediaOrigins;
export const CAPTIONS_SPEECH_PROVIDER = buildConfig.speechProvider;
/** Public demo grants are requested only after the user's explicit Start action. */
export const CAPTIONS_PUBLIC_DEMO = import.meta.env.MODE === "judge";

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

/**
 * Gateway wake loop (Task 15.c, C-3; `src/access/gateway-wake.ts`). The hosted gateway runs on
 * Render's free plan, which sleeps after 15 minutes without traffic and takes about 30-120 s to
 * start again. That is longer than every stream startup deadline (10 s < 12 s < 18 s above), which
 * only bound a gateway that is already running. So Unlock and Start first check `GET /health`:
 * - The first probe gets 3 s. A running gateway answers well within it, so a warm Unlock or
 *   Start adds one health round trip and the user sees no "starting" message.
 * - If it fails, the panel says the caption service is starting, and Captions repeats an 8 s
 *   probe followed by a 2 s pause. Each probe stays below Chrome's 30 s limit for a pending fetch
 *   in the service worker, and a keep-alive extension call before each probe resets its idle timer.
 * - The whole wait is bounded by 90 s from the first probe. That covers a typical wake; a slower
 *   one ends with the "wait a minute, then try again" failure while the service keeps starting.
 * The wake loop covers the cold start before any stream exists. Once the gateway answers, the 18 s
 * ready wait covers only provider opening. Start obtains the tab-capture stream ID after this wait,
 * because the ID expires within seconds.
 */
export const GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS = 3_000;
export const GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS = 8_000;
export const GATEWAY_WAKE_RETRY_DELAY_MS = 2_000;
export const GATEWAY_WAKE_BUDGET_MS = 90_000;
/**
 * Pre-warm: when a side panel view opens (`panel.initialize` with reason `open`), one
 * `GET /health` (no user data) starts waking a sleeping service before the user unlocks or starts.
 * Its result is ignored. The 60 s timeout lets Render hold the request through most of a wake; at
 * most one runs per 60 s, so React StrictMode's second port does not repeat it. Reconnects after
 * Chrome stops the idle worker (about every 30 s while a panel is open) never pre-warm, so an open
 * panel does not keep the gateway awake.
 */
export const GATEWAY_PREWARM_TIMEOUT_MS = 60_000;
export const GATEWAY_PREWARM_MIN_INTERVAL_MS = 60_000;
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
