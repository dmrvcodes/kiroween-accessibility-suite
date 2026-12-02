import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GATEWAY_END_CODES, type GatewayEndCode } from "@accessibility/core/speech-protocol";
import {
  GATEWAY_READY_TIMEOUT_MS,
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_DEADLINE_MS,
  RECONNECT_MAX_ATTEMPTS,
  RECONNECT_MAX_DELAY_MS,
} from "../src/config";
import {
  backoffCapMs,
  DEFAULT_RECONNECT_POLICY,
  isRetryableLoss,
  nextReconnect,
  reconnectDelayMs,
  validateReconnectPolicy,
  type ConnectionLoss,
  type ReconnectDecision,
  type ReconnectPolicy,
} from "../src/offscreen/reconnect-policy";

const policy = DEFAULT_RECONNECT_POLICY;

describe("reconnect policy schedule (C-5)", () => {
  it("doubles the cap per attempt up to maxDelayMs", () => {
    expect([1, 2, 3, 4, 5, 6].map((attempt) => backoffCapMs(policy, attempt))).toEqual([
      500, 1000, 2000, 4000, 4000, 4000,
    ]);
  });

  it("draws an equal-jitter delay in [cap/2, cap) from the injected random source", () => {
    expect(reconnectDelayMs(policy, 1, () => 0)).toBe(250);
    expect(reconnectDelayMs(policy, 3, () => 0.5)).toBe(1500);
    expect(reconnectDelayMs(policy, 4, () => 0.999_999)).toBe(3999);
    expect(reconnectDelayMs(policy, 2, () => Number.NaN)).toBe(500); // invalid samples clamp to 0
    expect(reconnectDelayMs(policy, 2, () => 7)).toBeLessThan(1000);
  });

  it("property: every delay stays within its jitter bounds", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 40 }), fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (attempt, r) => {
        const cap = backoffCapMs(policy, attempt);
        const delay = reconnectDelayMs(policy, attempt, () => r);
        return delay >= cap / 2 && delay < cap && delay <= policy.maxDelayMs;
      }),
    );
  });

  it("stops after maxAttempts and never schedules an attempt at or past the deadline", () => {
    expect(nextReconnect(policy, { attemptsMade: 4, lostAtMs: 0 }, 100, () => 0)).toEqual({
      kind: "exhausted",
      why: "attempts",
    });
    expect(nextReconnect(policy, { attemptsMade: 1, lostAtMs: 0 }, 1_000, () => 0)).toEqual({
      kind: "retry",
      attempt: 2,
      delayMs: 500,
    });
    // 400 ms before the deadline, the 500 ms delay of attempt 2 would end past it.
    expect(nextReconnect(policy, { attemptsMade: 1, lostAtMs: 0 }, policy.deadlineMs - 400, () => 0)).toEqual({
      kind: "exhausted",
      why: "deadline",
    });
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: policy.deadlineMs + 10_000 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (attemptsMade, now, r) => {
          const decision = nextReconnect(policy, { attemptsMade, lostAtMs: 0 }, now, () => r);
          if (decision.kind === "exhausted") return true;
          return decision.attempt <= policy.maxAttempts && now + decision.delayMs < policy.deadlineMs;
        },
      ),
    );
  });

  it("rejects an unbounded or inconsistent policy", () => {
    expect(() => validateReconnectPolicy({ ...policy, maxAttempts: 0 })).toThrow(RangeError);
    expect(() => validateReconnectPolicy({ ...policy, deadlineMs: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => validateReconnectPolicy({ ...policy, maxDelayMs: 100 })).toThrow(RangeError);
  });
});

describe("reconnect deadline and the stream-ready wait (C-5, Task 15.b)", () => {
  // The policy that entrypoints/offscreen/main.ts builds from src/config.ts.
  const production: ReconnectPolicy = {
    maxAttempts: RECONNECT_MAX_ATTEMPTS,
    baseDelayMs: RECONNECT_BASE_DELAY_MS,
    maxDelayMs: RECONNECT_MAX_DELAY_MS,
    deadlineMs: RECONNECT_DEADLINE_MS,
  };
  const longestJitter = (): number => 0.999_999;
  const retryDelay = (decision: ReconnectDecision): number => {
    if (decision.kind !== "retry") throw new Error(`expected a retry, got ${decision.why}`);
    return decision.delayMs;
  };

  it("uses the same values as DEFAULT_RECONNECT_POLICY", () => {
    expect(production).toEqual(DEFAULT_RECONNECT_POLICY);
  });

  it("fits one full ready wait after the longest first backoff and then still starts a second attempt", () => {
    const firstTimedOutAt =
      retryDelay(nextReconnect(production, { attemptsMade: 0, lostAtMs: 0 }, 0, longestJitter)) + GATEWAY_READY_TIMEOUT_MS;
    expect(firstTimedOutAt).toBeLessThan(production.deadlineMs);
    const second = nextReconnect(production, { attemptsMade: 1, lostAtMs: 0 }, firstTimedOutAt, longestJitter);
    expect(second).toMatchObject({ kind: "retry", attempt: 2 });
    // The second attempt keeps at least 10 s before the deadline (about 0.5 s with the former 20 s).
    expect(production.deadlineMs - (firstTimedOutAt + retryDelay(second))).toBeGreaterThanOrEqual(10_000);
  });

  it("does not fit four full ready waits, so the deadline bounds slow failures", () => {
    let shortest = 0;
    for (let attempt = 1; attempt <= production.maxAttempts; attempt += 1) {
      shortest += reconnectDelayMs(production, attempt, () => 0) + GATEWAY_READY_TIMEOUT_MS;
    }
    expect(shortest).toBeGreaterThan(production.deadlineMs); // 75.75 s even with the shortest delays
  });
});

describe("reconnect classification", () => {
  const retryableCodes: readonly GatewayEndCode[] = [
    "provider_unavailable",
    "provider_error",
    "server_busy",
    "server_shutdown",
    "idle_timeout",
    "concurrency_limit",
  ];

  it("retries transport losses and transient gateway ends only", () => {
    const transport: ConnectionLoss[] = [
      { kind: "socket_closed" },
      { kind: "socket_error" },
      { kind: "send_failed" },
      { kind: "ready_timeout" },
    ];
    for (const loss of transport) expect(isRetryableLoss(loss)).toBe(true);
    for (const kind of ["aborted", "protocol_violation", "protocol_mismatch"] as const) {
      expect(isRetryableLoss({ kind })).toBe(false);
    }
    for (const code of GATEWAY_END_CODES) {
      expect(isRetryableLoss({ kind: "gateway_end", code })).toBe(retryableCodes.includes(code));
    }
  });

  it("never retries credential, quota or limit endings", () => {
    for (const code of ["unauthorized", "quota_exhausted", "session_duration_exceeded", "unsupported_version"] as const) {
      expect(isRetryableLoss({ kind: "gateway_end", code })).toBe(false);
    }
  });
});
