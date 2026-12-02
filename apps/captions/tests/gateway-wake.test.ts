/**
 * Gateway wake loop (Captions Task 15.c, C-3): the bounded health probe, the wake loop's order,
 * budget and abort behaviour, the pre-warm gate, and a virtual-clock property for Unlock.
 */
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessController } from "../src/access/access-controller";
import type { AccessView } from "../src/access/access-state";
import { CredentialStore, type KeyValueArea } from "../src/access/credential-store";
import {
  createAbortableSleep,
  createPrewarm,
  probeHealth,
  waitForGateway,
  type GatewayWaitOptions,
  type HealthFetch,
  type HealthResponse,
} from "../src/access/gateway-wake";
import {
  GATEWAY_HEALTH_URL,
  GATEWAY_PREWARM_MIN_INTERVAL_MS,
  GATEWAY_PREWARM_TIMEOUT_MS,
  GATEWAY_READY_TIMEOUT_MS,
  GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS,
  GATEWAY_WAKE_BUDGET_MS,
  GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS,
  GATEWAY_WAKE_RETRY_DELAY_MS,
} from "../src/config";

afterEach(() => {
  vi.useRealTimers();
});

const URL = "https://gateway.example/health";
const HEALTHY = { status: "ok", service: "speech-gateway", protocolVersion: 1, provider: "fake" };

function reply(status: number, json: () => Promise<unknown>): HealthFetch {
  return async () => ({ status, json });
}

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

describe("gateway wake configuration (Task 15.c)", () => {
  it("derives the health URL from the gateway base URL and keeps the documented bounds", () => {
    expect(GATEWAY_HEALTH_URL).toBe("http://127.0.0.1:8787/health");
    expect(GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS).toBe(3_000);
    expect(GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS).toBe(8_000);
    expect(GATEWAY_WAKE_RETRY_DELAY_MS).toBe(2_000);
    expect(GATEWAY_WAKE_BUDGET_MS).toBe(90_000);
    expect(GATEWAY_PREWARM_TIMEOUT_MS).toBe(60_000);
    expect(GATEWAY_PREWARM_MIN_INTERVAL_MS).toBe(60_000);
    // Each probe stays below Chrome's 30 s pending-fetch limit; the budget covers a typical
    // 30-120 s Render wake far beyond the 18 s ready wait, which only bounds a running gateway.
    expect(GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS).toBeLessThan(30_000);
    expect(GATEWAY_WAKE_BUDGET_MS).toBeGreaterThan(GATEWAY_READY_TIMEOUT_MS);
  });
});

describe("probeHealth (C-3)", () => {
  it("is true for a 2xx speech-gateway body and sends an uncached GET", async () => {
    const calls: { url: string; method: string; cache: string }[] = [];
    const fetch: HealthFetch = async (url, init) => {
      calls.push({ url, method: init.method, cache: init.cache });
      return { status: 200, json: async () => HEALTHY };
    };
    expect(await probeHealth(fetch, URL, 1_000)).toBe(true);
    expect(calls).toEqual([{ url: URL, method: "GET", cache: "no-store" }]);
  });

  it("is false for an HTML page, another service, a non-2xx status or a rejected fetch", async () => {
    const cases: HealthFetch[] = [
      reply(200, () => Promise.reject(new SyntaxError("Unexpected token '<'"))),
      reply(200, async () => ({ status: "ok", service: "another-service" })),
      reply(200, async () => ({ status: "starting", service: "speech-gateway" })),
      reply(503, async () => HEALTHY),
      reply(302, async () => HEALTHY),
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => {
        throw new TypeError("synchronous failure");
      },
    ];
    for (const fetch of cases) expect(await probeHealth(fetch, URL, 1_000)).toBe(false);
  });

  it("aborts a hanging request at its timeout and clears its timer", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null = null;
    const fetch: HealthFetch = (_url, init) => {
      signal = init.signal;
      return never<HealthResponse>();
    };
    let settled: boolean | null = null;
    void probeHealth(fetch, URL, 3_000).then((value) => {
      settled = value;
    });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(settled).toBeNull();
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(false);
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts when the caller's signal aborts, also while the body is being read", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    let signal: AbortSignal | null = null;
    const fetch: HealthFetch = async (_url, init) => {
      signal = init.signal;
      return { status: 200, json: () => never() };
    };
    const probe = probeHealth(fetch, URL, 60_000, caller.signal);
    await vi.advanceTimersByTimeAsync(10);
    caller.abort();
    expect(await probe).toBe(false);
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    expect(await probeHealth(fetch, URL, 60_000, caller.signal)).toBe(false); // already aborted
    expect(vi.getTimerCount()).toBe(0);
  });
});

/** Virtual-time wake loop: `answers` are the probe results in order (default false). */
function loop(answers: readonly boolean[], overrides: Partial<GatewayWaitOptions> = {}) {
  let now = 0;
  const log: string[] = [];
  const timeouts: number[] = [];
  const pending = [...answers];
  const options: GatewayWaitOptions = {
    probe: async (timeoutMs) => {
      log.push(`probe:${timeoutMs}`);
      timeouts.push(timeoutMs);
      const answer = pending.shift() ?? false;
      if (!answer) now += timeoutMs;
      return answer;
    },
    now: () => now,
    sleep: async (ms) => {
      log.push(`sleep:${ms}`);
      now += ms;
    },
    keepAlive: () => {
      log.push("keepAlive");
    },
    onWaking: () => {
      log.push("waking");
    },
    firstTimeoutMs: 3_000,
    attemptTimeoutMs: 8_000,
    retryDelayMs: 2_000,
    budgetMs: 90_000,
    ...overrides,
  };
  return { options, log, timeouts, elapsed: () => now };
}

describe("waitForGateway (C-3)", () => {
  it("returns at once for a running gateway: one probe, no waking, keep-alive or pause", async () => {
    const t = loop([true]);
    expect(await waitForGateway(t.options)).toEqual({ ok: true });
    expect(t.log).toEqual(["probe:3000"]);
  });

  it("says it is waking once and keeps the worker alive before each retry probe", async () => {
    const t = loop([false, false, true]);
    expect(await waitForGateway(t.options)).toEqual({ ok: true });
    expect(t.log).toEqual(["probe:3000", "waking", "keepAlive", "probe:8000", "sleep:2000", "keepAlive", "probe:8000"]);
  });

  it("gives up within the budget when the gateway never answers", async () => {
    const t = loop([]);
    expect(await waitForGateway(t.options)).toEqual({ ok: false, reason: "unreachable" });
    expect(t.elapsed()).toBeLessThanOrEqual(90_000 + 8_000);
    expect(t.elapsed()).toBeGreaterThanOrEqual(90_000);
    expect(t.timeouts.every((ms) => ms <= 8_000)).toBe(true);
    expect(t.log.filter((entry) => entry === "waking")).toHaveLength(1);
    // The last probe is cut to the remaining budget: 3 s + 8 x (8 s + 2 s) = 83 s, then 7 s left.
    expect(t.timeouts.at(-1)).toBe(7_000);
  });

  it("returns aborted at once when Stop aborts a probe, and probes no further", async () => {
    const abort = new AbortController();
    let probes = 0;
    const t = loop([], {
      signal: abort.signal,
      probe: (timeoutMs, signal) => {
        probes += 1;
        expect(signal).toBe(abort.signal);
        return probes === 1 ? Promise.resolve(false) : never<boolean>();
      },
    });
    const waiting = waitForGateway(t.options);
    await flushMicrotasks();
    expect(probes).toBe(2);
    abort.abort();
    expect(await waiting).toEqual({ ok: false, reason: "aborted" });
    expect(probes).toBe(2);
    expect(t.log.filter((entry) => entry.startsWith("sleep"))).toEqual([]);
  });

  it("returns aborted at once when Stop aborts a pause, and probes no further", async () => {
    const abort = new AbortController();
    let pauses = 0;
    const t = loop([], {
      signal: abort.signal,
      sleep: (_ms, signal) => {
        pauses += 1;
        expect(signal).toBe(abort.signal);
        return never<void>();
      },
    });
    const waiting = waitForGateway(t.options);
    await flushMicrotasks();
    expect(pauses).toBe(1);
    abort.abort();
    expect(await waiting).toEqual({ ok: false, reason: "aborted" });
    expect(t.timeouts).toEqual([3_000, 8_000]);
  });

  it("does not probe when already aborted", async () => {
    const abort = new AbortController();
    abort.abort();
    const t = loop([true], { signal: abort.signal });
    expect(await waitForGateway(t.options)).toEqual({ ok: false, reason: "aborted" });
    expect(t.log).toEqual([]);
  });

  it("never throws: failing callbacks are contained and keep-alive failures are ignored", async () => {
    const reported: unknown[] = [];
    const t = loop([false, false, true], {
      keepAlive: () => Promise.reject(new Error("keep-alive rejected")),
      onWaking: () => {
        throw new Error("publish failed");
      },
      report: (error) => reported.push(error),
    });
    expect(await waitForGateway(t.options)).toEqual({ ok: true });
    await Promise.resolve();
    expect(reported.map(String)).toEqual([
      "Error: publish failed",
      "Error: keep-alive rejected",
      "Error: keep-alive rejected",
    ]);

    let calls = 0;
    const throwing = loop([], {
      probe: () => {
        calls += 1;
        if (calls < 3) throw new Error("probe threw");
        return Promise.resolve(true);
      },
      keepAlive: () => {
        throw new Error("keep-alive threw");
      },
    });
    expect(await waitForGateway(throwing.options)).toEqual({ ok: true });

    const brokenPause = loop([], { sleep: () => Promise.reject(new Error("timer failed")) });
    expect(await waitForGateway(brokenPause.options)).toEqual({ ok: false, reason: "unreachable" });
    expect(brokenPause.timeouts).toEqual([3_000, 8_000]); // no retry without a pause

    const brokenClock = loop([false], {
      now: () => {
        throw new Error("clock failed");
      },
    });
    expect(await waitForGateway(brokenClock.options)).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("createAbortableSleep", () => {
  it("resolves after the delay, or at once and without a timer when aborted", async () => {
    vi.useFakeTimers();
    const sleep = createAbortableSleep({
      setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
      clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
    });
    let done = false;
    void sleep(2_000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);

    const abort = new AbortController();
    const pausing = sleep(2_000, abort.signal);
    expect(vi.getTimerCount()).toBe(1);
    abort.abort();
    await pausing;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("createPrewarm (Task 15.c)", () => {
  it("runs at most one probe at a time and at most one per interval", async () => {
    let now = 0;
    const probes: { resolve(): void }[] = [];
    const prewarm = createPrewarm({
      probe: () =>
        new Promise<void>((resolve) => {
          probes.push({ resolve });
        }),
      now: () => now,
      minIntervalMs: 60_000,
    });
    expect(prewarm()).toBe("started");
    now = 61_000;
    expect(prewarm()).toBe("in_flight");
    probes[0]?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(prewarm()).toBe("started");
    probes[1]?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    now = 61_000 + 59_999;
    expect(prewarm()).toBe("too_soon");
    now = 61_000 + 60_000;
    expect(prewarm()).toBe("started");
    expect(probes).toHaveLength(3);
  });

  it("never throws and is not blocked by a failed probe", async () => {
    let now = 0;
    const reported: unknown[] = [];
    let mode: "throw" | "reject" = "throw";
    const prewarm = createPrewarm({
      probe: () => {
        if (mode === "throw") throw new Error("probe threw");
        return Promise.reject(new Error("probe rejected"));
      },
      now: () => now,
      minIntervalMs: 60_000,
      report: (error) => reported.push(error),
    });
    expect(prewarm()).toBe("started");
    await Promise.resolve();
    await Promise.resolve();
    now = 60_000;
    mode = "reject";
    expect(prewarm()).toBe("started");
    await Promise.resolve();
    await Promise.resolve();
    expect(reported.map(String)).toEqual(["Error: probe threw", "Error: probe rejected"]);

    const brokenClock = createPrewarm({
      probe: () => Promise.resolve(),
      now: () => {
        throw new Error("clock failed");
      },
      minIntervalMs: 60_000,
    });
    expect(brokenClock()).toBe("failed");
  });
});

class MemoryArea implements KeyValueArea {
  readonly items = new Map<string, unknown>();
  async get(key: string): Promise<Record<string, unknown>> {
    return this.items.has(key) ? { [key]: this.items.get(key) } : {};
  }
  async set(items: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(items)) this.items.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.items.delete(key);
  }
}

/**
 * A sleeping gateway on a virtual clock: a request is held until the service is awake at
 * `wakeAt`, then answered after `latency`, unless the probe's timeout comes first.
 */
function sleepingGateway(wakeAt: number, latency: number) {
  let now = 0;
  const timeouts: number[] = [];
  return {
    timeouts,
    now: () => now,
    probe: async (timeoutMs: number): Promise<boolean> => {
      timeouts.push(timeoutMs);
      const answeredAt = Math.max(now, wakeAt) + latency;
      if (answeredAt <= now + timeoutMs) {
        now = answeredAt;
        return true;
      }
      now += timeoutMs;
      return false;
    },
    sleep: async (ms: number): Promise<void> => {
      now += ms;
    },
  };
}

/** Unlock with the real AccessController: it exchanges the code only after the wait is ok. */
async function unlockAgainst(gateway: ReturnType<typeof sleepingGateway>) {
  const exchangedAt: number[] = [];
  const views: AccessView[] = [];
  const controller = new AccessController({
    store: new CredentialStore(new MemoryArea(), gateway.now),
    exchange: async () => {
      exchangedAt.push(gateway.now());
      return { ok: true, credential: "sc1.credential", expiresAt: 10_000_000 };
    },
    publish: (view) => views.push(view),
    report: () => undefined,
    ensureGateway: async (onWaking) =>
      (
        await waitForGateway({
          probe: gateway.probe,
          now: gateway.now,
          sleep: gateway.sleep,
          keepAlive: () => undefined,
          onWaking,
          firstTimeoutMs: GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS,
          attemptTimeoutMs: GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS,
          retryDelayMs: GATEWAY_WAKE_RETRY_DELAY_MS,
          budgetMs: GATEWAY_WAKE_BUDGET_MS,
        })
      ).ok,
  });
  await controller.submit("invited-access-code");
  return { controller, exchangedAt, views };
}

describe("wake loop property (C-3)", () => {
  const MAX_LATENCY = 500;
  const bounded = (gateway: ReturnType<typeof sleepingGateway>): void => {
    expect(gateway.timeouts.every((ms) => ms <= GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS)).toBe(true);
    expect(gateway.now()).toBeLessThanOrEqual(GATEWAY_WAKE_BUDGET_MS + GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS);
  };

  it("exchanges exactly once, after the wake, for any wake within the budget", async () => {
    await fc.assert(
      fc.asyncProperty(
        // Latest wake that is always caught: a pause plus the answer latency before the budget ends.
        fc.integer({ min: 0, max: GATEWAY_WAKE_BUDGET_MS - GATEWAY_WAKE_RETRY_DELAY_MS - MAX_LATENCY }),
        fc.integer({ min: 0, max: MAX_LATENCY }),
        async (wakeAt, latency) => {
          const gateway = sleepingGateway(wakeAt, latency);
          const { controller, exchangedAt, views } = await unlockAgainst(gateway);
          expect(exchangedAt).toHaveLength(1);
          expect(exchangedAt[0]).toBeGreaterThanOrEqual(wakeAt);
          expect(controller.view).toEqual({ status: "ready", expiresAt: 10_000_000 });
          // "Starting the caption service" appears exactly when the first quick probe missed the wake.
          const waking = views.some((view) => view.status === "exchanging" && view.waking === true);
          expect(waking).toBe(wakeAt + latency > GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS);
          bounded(gateway);
        },
      ),
    );
  });

  it("never exchanges and reports gateway_unreachable for a wake beyond the budget", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: GATEWAY_WAKE_BUDGET_MS + 1, max: 3 * GATEWAY_WAKE_BUDGET_MS }),
        fc.integer({ min: 0, max: MAX_LATENCY }),
        async (wakeAt, latency) => {
          const gateway = sleepingGateway(wakeAt, latency);
          const { controller, exchangedAt } = await unlockAgainst(gateway);
          expect(exchangedAt).toEqual([]);
          expect(controller.view).toEqual({ status: "none", reason: "gateway_unreachable" });
          bounded(gateway);
        },
      ),
    );
  });
});
