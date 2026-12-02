/**
 * Bounded reconnect policy for a lost gateway stream (C-5). Pure: no timers, no clock and no
 * browser globals. The offscreen controller supplies the time, the random source and the timers.
 *
 * Schedule: before attempt n (1-based) wait an "equal jitter" delay drawn from
 * `[cap(n) / 2, cap(n))`, where `cap(n) = min(maxDelayMs, baseDelayMs * 2^(n - 1))`. Equal jitter
 * keeps a minimum spacing between attempts (full jitter may retry immediately) while still
 * spreading clients that lost the same gateway. The policy is exhausted after `maxAttempts`
 * attempts, or when the next attempt could not start before `deadlineMs` after the loss.
 *
 * Retry classification (only after a session was streaming; a failed Start is never retried):
 *
 * | Loss                                                    | Retry | Why                                                  |
 * |---------------------------------------------------------|-------|------------------------------------------------------|
 * | socket closed or errored without `stream.end`           | yes   | network or gateway process loss                      |
 * | no `stream.ready` within the ready timeout              | yes   | transient network or gateway stall                   |
 * | sending audio failed                                    | yes   | socket broke under us                                |
 * | `provider_unavailable`, `provider_error`                | yes   | upstream provider hiccup                             |
 * | `server_busy`, `server_shutdown`, `idle_timeout`        | yes   | gateway restart or capacity, usually short-lived     |
 * | `concurrency_limit`                                     | yes   | the lost stream may still hold the grant's lease     |
 * | `unauthorized`                                          | no    | credential expired or revoked: ask for the code      |
 * | `quota_exhausted`, `session_duration_exceeded`          | no    | a limit was reached; retrying cannot succeed         |
 * | `origin_not_allowed`, `unsupported_*`, `invalid_configuration` | no | configuration error                          |
 * | `unsupported_version`, protocol violations, `malformed_message`, `not_configured`, `stale_session`, `bad_sequence`, `frame_too_large` | no | fail closed (Task 2) |
 * | user Stop, tab closed, capture ended                    | no    | never reach this policy; the session ends            |
 */
import type { GatewayEndCode } from "@accessibility/core/speech-protocol";

export interface ReconnectPolicy {
  /** Attempts after the loss, at least 1. */
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  /** Total time after the loss within which an attempt may still start. */
  readonly deadlineMs: number;
}

/** Same values as the `RECONNECT_*` constants in `src/config.ts` (kept equal by a test). */
export const DEFAULT_RECONNECT_POLICY: ReconnectPolicy = {
  maxAttempts: 4,
  baseDelayMs: 500,
  maxDelayMs: 4_000,
  deadlineMs: 30_000,
};

/** Returns a number in `[0, 1)`, like `Math.random`. Injected so tests are deterministic. */
export type RandomSource = () => number;

/** Why a gateway connection ended or could not be opened, as seen by the client. */
export type ConnectionLoss =
  | { readonly kind: "socket_closed" }
  | { readonly kind: "socket_error" }
  | { readonly kind: "send_failed" }
  | { readonly kind: "ready_timeout" }
  | { readonly kind: "aborted" }
  | { readonly kind: "protocol_violation" }
  | { readonly kind: "protocol_mismatch" }
  | { readonly kind: "gateway_end"; readonly code: GatewayEndCode };

const RETRYABLE_END_CODES: ReadonlySet<GatewayEndCode> = new Set<GatewayEndCode>([
  "provider_unavailable",
  "provider_error",
  "server_busy",
  "server_shutdown",
  "idle_timeout",
  "concurrency_limit",
]);

export function isRetryableLoss(loss: ConnectionLoss): boolean {
  switch (loss.kind) {
    case "socket_closed":
    case "socket_error":
    case "send_failed":
    case "ready_timeout":
      return true;
    case "aborted":
    case "protocol_violation":
    case "protocol_mismatch":
      return false;
    case "gateway_end":
      return RETRYABLE_END_CODES.has(loss.code);
  }
}

export function validateReconnectPolicy(policy: ReconnectPolicy): ReconnectPolicy {
  if (!Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1) {
    throw new RangeError("maxAttempts must be a positive integer");
  }
  for (const key of ["baseDelayMs", "maxDelayMs", "deadlineMs"] as const) {
    if (!Number.isFinite(policy[key]) || policy[key] <= 0) throw new RangeError(`${key} must be positive`);
  }
  if (policy.maxDelayMs < policy.baseDelayMs) throw new RangeError("maxDelayMs must not be below baseDelayMs");
  return policy;
}

/** Upper bound of the delay before attempt `attempt` (1-based). */
export function backoffCapMs(policy: ReconnectPolicy, attempt: number): number {
  const exponent = Math.min(Math.max(attempt - 1, 0), 30);
  return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** exponent);
}

/** Equal-jitter delay in `[cap / 2, cap)`. Out-of-range random values are clamped. */
export function reconnectDelayMs(policy: ReconnectPolicy, attempt: number, random: RandomSource): number {
  const cap = backoffCapMs(policy, attempt);
  const sample = random();
  const unit = Number.isFinite(sample) ? Math.min(Math.max(sample, 0), 1 - Number.EPSILON) : 0;
  return Math.floor(cap / 2 + unit * (cap / 2));
}

export interface ReconnectProgress {
  /** Attempts already started since the loss. */
  readonly attemptsMade: number;
  /** Clock time of the loss. */
  readonly lostAtMs: number;
}

export type ReconnectDecision =
  | { readonly kind: "retry"; readonly attempt: number; readonly delayMs: number }
  | { readonly kind: "exhausted"; readonly why: "attempts" | "deadline" };

/** Decides whether and when the next attempt starts. Never schedules past the deadline. */
export function nextReconnect(
  policy: ReconnectPolicy,
  progress: ReconnectProgress,
  nowMs: number,
  random: RandomSource,
): ReconnectDecision {
  if (progress.attemptsMade >= policy.maxAttempts) return { kind: "exhausted", why: "attempts" };
  const attempt = progress.attemptsMade + 1;
  const delayMs = reconnectDelayMs(policy, attempt, random);
  if (nowMs + delayMs >= progress.lostAtMs + policy.deadlineMs) return { kind: "exhausted", why: "deadline" };
  return { kind: "retry", attempt, delayMs };
}
