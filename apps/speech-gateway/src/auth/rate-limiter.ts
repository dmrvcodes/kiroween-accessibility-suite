/**
 * In-memory token bucket per client key (C-12), used to slow access-code guessing.
 *
 * Each key starts with `burst` tokens and regains `perMinute` tokens per minute up to `burst`.
 * The table is bounded: when it is full, the least recently inserted key is dropped (Map order),
 * so a flood of new addresses cannot grow memory without limit. Like grants, buckets reset on
 * restart. Behind a reverse proxy every request shares the proxy address unless Fastify's
 * `trustProxy` is configured for that proxy (not done in the MVP).
 */
export interface RateLimiterOptions {
  readonly perMinute: number;
  readonly burst: number;
  readonly maxKeys?: number;
}

export type RateVerdict = { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number };

export interface RateLimiter {
  take(key: string, now: number): RateVerdict;
}

export function createRateLimiter({ perMinute, burst, maxKeys = 10_000 }: RateLimiterOptions): RateLimiter {
  if (!(perMinute > 0) || !(burst >= 1)) throw new RangeError("Rate limits must be positive.");
  const msPerToken = 60_000 / perMinute;
  const buckets = new Map<string, { tokens: number; updatedAt: number }>();

  return {
    take(key, now) {
      let bucket = buckets.get(key);
      if (bucket === undefined) {
        if (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next();
          if (oldest.done !== true) buckets.delete(oldest.value);
        }
        bucket = { tokens: burst, updatedAt: now };
        buckets.set(key, bucket);
      } else {
        const elapsed = Math.max(0, now - bucket.updatedAt);
        bucket.tokens = Math.min(burst, bucket.tokens + elapsed / msPerToken);
        bucket.updatedAt = now;
      }
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return { ok: true };
      }
      return { ok: false, retryAfterMs: Math.ceil((1 - bucket.tokens) * msPerToken) };
    },
  };
}
