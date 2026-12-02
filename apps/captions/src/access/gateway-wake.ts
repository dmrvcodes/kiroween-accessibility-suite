/**
 * Gateway wake loop (Task 15.c, C-3).
 *
 * The hosted gateway runs on Render's free plan, which puts the service to sleep after 15 minutes
 * without traffic; the next request waits about 30-120 s while it starts again. The stream startup
 * deadlines (design "Stream startup deadlines": provider 10 s < gateway 12 s < client 18 s) only
 * bound a gateway that is already running. So before the access-code exchange and before a new
 * capture, Captions checks `GET /health` and, while the gateway does not answer, tells the user
 * that the caption service is starting and keeps checking within a fixed budget.
 *
 * - `probeHealth`: one bounded health check. True only for a 2xx JSON body of the speech gateway.
 * - `waitForGateway`: one quick probe; if it fails, `onWaking` once, then keep-alive, probe and
 *   pause until the gateway answers, the budget runs out or the caller aborts.
 * - `createPrewarm`: a gate for the single non-blocking probe sent when a side panel connects.
 *
 * Fetch, clock, sleep and keep-alive are injected; this module touches no extension API. None of
 * these functions throw. Health bodies are never logged.
 *
 * Keep-alive decision: `keepAlive` only resets the MV3 service worker's idle timer, so it is
 * started before each retry probe and not awaited. A thrown or rejected keep-alive is reported
 * (when `report` is given) and ignored, and the loop continues: its failure says nothing about
 * the gateway, and waiting for it could stretch the bounded wait.
 */
import { z } from "zod";

/** The part of a fetch `Response` the probe reads. */
export interface HealthResponse {
  readonly status: number;
  json(): Promise<unknown>;
}

export type HealthFetch = (
  url: string,
  init: { readonly method: "GET"; readonly cache: "no-store"; readonly signal: AbortSignal },
) => Promise<HealthResponse>;

/** The fields Captions relies on; the gateway also sends its protocol version and provider name. */
const healthBodySchema = z.object({
  status: z.literal("ok"),
  service: z.literal("speech-gateway"),
});

const ABORTED = Symbol("aborted");

/**
 * Sends one `GET` to `url` without using the HTTP cache. Aborts when `timeoutMs` elapses or
 * `signal` aborts, whichever comes first. Resolves true only for a 2xx response whose JSON body
 * is the speech gateway's `{ status: "ok", service: "speech-gateway" }`; any other status, a
 * non-JSON body (for example an HTML error page), another service, a network error or an abort
 * resolves false. Never rejects.
 */
export async function probeHealth(
  fetch: HealthFetch,
  url: string,
  timeoutMs: number,
  signal?: AbortSignal | undefined,
): Promise<boolean> {
  if (signal?.aborted === true) return false;
  const abort = new AbortController();
  const stop = (): void => abort.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop);
  try {
    // The race also bounds a fetch or body read that does not honour the abort signal.
    const answer = await raceAbort(readHealth(fetch, url, abort.signal), abort.signal, ABORTED);
    return answer === true;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

async function readHealth(fetch: HealthFetch, url: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "GET", cache: "no-store", signal });
    if (response.status < 200 || response.status > 299) return false;
    return healthBodySchema.safeParse(await response.json()).success;
  } catch {
    // Network failure, abort, or a body that is not JSON: the gateway is not answering (yet).
    return false;
  }
}

export type GatewayWaitResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "aborted" | "unreachable" };

const READY: GatewayWaitResult = { ok: true };
const WAIT_ABORTED: GatewayWaitResult = { ok: false, reason: "aborted" };
const UNREACHABLE: GatewayWaitResult = { ok: false, reason: "unreachable" };

export interface GatewayWaitOptions {
  /** One health check that resolves false on failure and by `timeoutMs` at the latest. */
  readonly probe: (timeoutMs: number, signal: AbortSignal | undefined) => Promise<boolean>;
  /** Milliseconds; the budget is measured from the start of the call. */
  readonly now: () => number;
  /** Resolves after `ms`, or earlier when `signal` aborts. */
  readonly sleep: (ms: number, signal: AbortSignal | undefined) => Promise<void>;
  /** Started (not awaited) before each retry probe so the service worker stays alive. */
  readonly keepAlive?: (() => unknown) | undefined;
  /** Called once, when the first probe fails: the caption service is starting. */
  readonly onWaking?: (() => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly firstTimeoutMs: number;
  readonly attemptTimeoutMs: number;
  readonly retryDelayMs: number;
  readonly budgetMs: number;
  /** Local diagnostics for a failing callback; never receives health bodies. */
  readonly report?: ((error: unknown) => void) | undefined;
}

/**
 * Waits until the gateway answers its health check.
 *
 * Order: a first probe with `firstTimeoutMs`; when it succeeds the result is `ok` without
 * `onWaking`, `keepAlive` or `sleep`. Otherwise `onWaking` runs once, then while budget remains:
 * `keepAlive()`, a probe with at most `attemptTimeoutMs` (never more than the remaining budget),
 * and on failure a pause of at most `retryDelayMs`. Every probe and pause ends by the budget, so
 * the call takes at most `budgetMs` when the probe honours its timeout. An abort before or during
 * a probe or pause returns `aborted` at once. A throwing probe counts as a failed probe; a failing
 * pause ends the wait as `unreachable`, so retries can never run without a delay. Never rejects.
 */
export async function waitForGateway(options: GatewayWaitOptions): Promise<GatewayWaitResult> {
  try {
    return await runWait(options);
  } catch (error: unknown) {
    // Only the injected clock can reach this; every other callback is guarded. Fail closed.
    reportSafely(options, error);
    return options.signal?.aborted === true ? WAIT_ABORTED : UNREACHABLE;
  }
}

async function runWait(options: GatewayWaitOptions): Promise<GatewayWaitResult> {
  const { signal } = options;
  if (signal?.aborted === true) return WAIT_ABORTED;
  const startedAt = options.now();
  const remaining = (): number => options.budgetMs - (options.now() - startedAt);

  const first = await probeOnce(options, Math.min(options.firstTimeoutMs, options.budgetMs));
  if (first === ABORTED) return WAIT_ABORTED;
  if (first) return READY;

  try {
    options.onWaking?.();
  } catch (error: unknown) {
    reportSafely(options, error);
  }

  for (;;) {
    const beforeProbe = remaining();
    if (beforeProbe <= 0) return UNREACHABLE;
    startKeepAlive(options);
    const answered = await probeOnce(options, Math.min(options.attemptTimeoutMs, beforeProbe));
    if (answered === ABORTED) return WAIT_ABORTED;
    if (answered) return READY;

    const beforePause = remaining();
    if (beforePause <= 0) return UNREACHABLE;
    const paused = await pauseOnce(options, Math.min(options.retryDelayMs, beforePause));
    if (paused === ABORTED) return WAIT_ABORTED;
    if (paused === "failed") return UNREACHABLE;
  }
}

async function probeOnce(options: GatewayWaitOptions, timeoutMs: number): Promise<boolean | typeof ABORTED> {
  let answer: boolean | typeof ABORTED;
  try {
    answer = await raceAbort(options.probe(timeoutMs, options.signal), options.signal, ABORTED);
  } catch (error: unknown) {
    reportSafely(options, error);
    answer = false;
  }
  if (answer !== true && options.signal?.aborted === true) return ABORTED;
  return answer === true;
}

async function pauseOnce(options: GatewayWaitOptions, ms: number): Promise<"done" | "failed" | typeof ABORTED> {
  try {
    const slept = await raceAbort(
      Promise.resolve(options.sleep(ms, options.signal)).then(() => "done" as const),
      options.signal,
      ABORTED,
    );
    return options.signal?.aborted === true ? ABORTED : slept;
  } catch (error: unknown) {
    if (options.signal?.aborted === true) return ABORTED;
    reportSafely(options, error);
    return "failed";
  }
}

function startKeepAlive(options: GatewayWaitOptions): void {
  if (options.keepAlive === undefined) return;
  try {
    const pending: unknown = options.keepAlive();
    if (isPromiseLike(pending)) pending.then(undefined, (error: unknown) => reportSafely(options, error));
  } catch (error: unknown) {
    reportSafely(options, error);
  }
}

export interface PrewarmOptions {
  /** One health probe; its result is ignored. */
  readonly probe: () => Promise<unknown>;
  readonly now: () => number;
  /** Minimum time between the starts of two probes. */
  readonly minIntervalMs: number;
  readonly report?: ((error: unknown) => void) | undefined;
}

export type PrewarmOutcome = "started" | "in_flight" | "too_soon" | "failed";

/**
 * Returns a trigger that starts at most one probe at a time and at most one per `minIntervalMs`.
 * The trigger returns at once (it never waits for the probe) and never throws.
 */
export function createPrewarm(options: PrewarmOptions): () => PrewarmOutcome {
  let inFlight = false;
  let lastStartedAt: number | null = null;
  const settle = (): void => {
    inFlight = false;
  };
  return () => {
    try {
      if (inFlight) return "in_flight";
      const at = options.now();
      if (lastStartedAt !== null && at - lastStartedAt < options.minIntervalMs) return "too_soon";
      lastStartedAt = at;
      inFlight = true;
      let pending: Promise<unknown>;
      try {
        pending = Promise.resolve(options.probe());
      } catch (error: unknown) {
        pending = Promise.reject(error);
      }
      pending.then(settle, (error: unknown) => {
        settle();
        reportSafely(options, error);
      });
      return "started";
    } catch (error: unknown) {
      reportSafely(options, error);
      return "failed";
    }
  };
}

export interface WakeTimers {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** A timer-based pause that ends early, and clears its timer, when `signal` aborts. */
export function createAbortableSleep(timers: WakeTimers): (ms: number, signal?: AbortSignal | undefined) => Promise<void> {
  return (ms, signal) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted === true) {
        resolve();
        return;
      }
      const finish = (): void => {
        timers.clearTimeout(handle);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const handle = timers.setTimeout(finish, ms);
      signal?.addEventListener("abort", finish, { once: true });
    });
}

/** Settles with `work`, or with `aborted` as soon as `signal` aborts. Removes its listener. */
function raceAbort<T, A>(work: Promise<T>, signal: AbortSignal | undefined, aborted: A): Promise<T | A> {
  if (signal === undefined) return work;
  if (signal.aborted) return Promise.resolve(aborted);
  return new Promise<T | A>((resolve, reject) => {
    const onAbort = (): void => resolve(aborted);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function reportSafely(options: { readonly report?: ((error: unknown) => void) | undefined }, error: unknown): void {
  try {
    options.report?.(error);
  } catch {
    // A failing diagnostics sink has nowhere else to report to; the wait result is unaffected.
  }
}
