/**
 * Speech gateway location (`pnpm dev:gateway`, `apps/speech-gateway`). The development gateway
 * listens on loopback and uses the deterministic fake provider by default
 * (`SPEECH_PROVIDER=fake`), so audio does not leave this computer in this build.
 *
 * To use another gateway, change `GATEWAY_BASE_URL` and rebuild: `wxt.config.ts` derives the
 * single host permission from it (needed so the service worker can POST the access-code
 * exchange without CORS), and the stream URL uses the matching ws:// or wss:// scheme.
 * A hosted gateway must use https://, so the code and credential travel over TLS.
 *
 * This module has no browser globals so `wxt.config.ts` can import it.
 */
import { CREDENTIAL_EXCHANGE_PATH } from "@accessibility/core/speech-protocol";

export const GATEWAY_BASE_URL = "http://127.0.0.1:8787";

export const GATEWAY_CREDENTIALS_URL = new URL(CREDENTIAL_EXCHANGE_PATH, GATEWAY_BASE_URL).href;
export const GATEWAY_STREAM_URL = gatewayStreamUrl(GATEWAY_BASE_URL);
/** Narrowest match pattern for the gateway origin, e.g. `http://127.0.0.1:8787/*`. */
export const GATEWAY_HOST_PERMISSION = `${new URL(GATEWAY_BASE_URL).origin}/*`;

export function gatewayStreamUrl(baseUrl: string): string {
  const url = new URL("/stream", baseUrl);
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
