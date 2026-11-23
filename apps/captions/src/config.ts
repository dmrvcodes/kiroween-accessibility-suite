/**
 * Speech gateway stream endpoint (`pnpm dev:gateway`, `apps/speech-gateway`). The development
 * gateway listens on loopback and uses the deterministic fake provider by default
 * (`SPEECH_PROVIDER=fake`), so audio does not leave this computer in this build.
 * Task 6 replaces this with a configured gateway URL and a short-lived credential.
 */
export const GATEWAY_STREAM_URL = "ws://127.0.0.1:8787/stream";
export const GATEWAY_READY_TIMEOUT_MS = 5000;
/** Below Chrome's 30 s service-worker idle timeout. */
export const HEARTBEAT_MS = 20_000;
/** About five seconds at 48 kHz PCM16 mono, also bounded independently by time. */
export const AUDIO_QUEUE_MAX_BYTES = 512 * 1024;
export const AUDIO_QUEUE_MAX_DURATION_MS = 5_000;
