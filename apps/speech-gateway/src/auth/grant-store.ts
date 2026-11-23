/**
 * Access grants and their counters (C-12).
 *
 * A grant is one configured access code. It is identified by a hash of its configured
 * access-code hash, so neither the code nor its scrypt hash appears in credentials.
 *
 * `GrantStore` is the port; `createInMemoryGrantStore` is the MVP adapter. The MVP has no server
 * persistence: counters live in process memory, so a restart resets used audio and active
 * streams. Every check-and-update is one synchronous call, which makes admission atomic in a
 * single Node process (no other admission can interleave). A shared or persistent adapter must
 * keep that guarantee, for example with one conditional update per reservation.
 */
import { createHash } from "node:crypto";

export interface GrantPolicy {
  /** Unix epoch milliseconds, or null for no grant expiry. */
  readonly expiresAt: number | null;
  readonly maxConcurrentStreams: number;
  /** Total received audio allowed across all streams of the grant. */
  readonly audioQuotaMs: number;
}

export interface GrantDefinition extends GrantPolicy {
  readonly id: string;
}

export interface GrantUsage {
  readonly activeStreams: number;
  readonly usedAudioMs: number;
}

export type GrantStatus = "active" | "unknown_grant" | "grant_expired" | "quota_exhausted";

/** One reserved stream slot of a grant. */
export interface GrantReservation {
  readonly expiresAt: number | null;
  /**
   * Counts received audio against the grant quota. Returns false once the quota is used up;
   * the stream must then end. Audio is counted even when it crosses the limit (capped at the quota).
   */
  consumeAudio(durationMs: number): boolean;
  /** Idempotent: releases the stream slot once. */
  release(): void;
}

export type ReserveResult =
  | { readonly ok: true; readonly reservation: GrantReservation }
  | { readonly ok: false; readonly code: Exclude<GrantStatus, "active"> | "concurrency_limit" };

export interface GrantStore {
  status(grantId: string, now: number): GrantStatus;
  /** Atomically checks expiry, quota and concurrency and reserves one stream slot. */
  reserveStream(grantId: string, now: number): ReserveResult;
  policy(grantId: string): GrantPolicy | undefined;
  usage(grantId: string): GrantUsage | undefined;
}

/** Derives the grant ID from a configured access-code hash. Not secret, but not logged either. */
export function grantIdFor(accessCodeHash: string): string {
  return createHash("sha256").update(`grant:${accessCodeHash}`, "utf8").digest("base64url").slice(0, 22);
}

interface GrantRecord {
  readonly policy: GrantPolicy;
  activeStreams: number;
  usedAudioMs: number;
}

export function createInMemoryGrantStore(definitions: readonly GrantDefinition[]): GrantStore {
  const records = new Map<string, GrantRecord>();
  for (const { id, ...policy } of definitions) {
    if (records.has(id)) throw new RangeError("Duplicate grant ID.");
    if (!Number.isInteger(policy.maxConcurrentStreams) || policy.maxConcurrentStreams < 1) {
      throw new RangeError("maxConcurrentStreams must be a positive integer.");
    }
    if (!(policy.audioQuotaMs > 0)) throw new RangeError("audioQuotaMs must be positive.");
    records.set(id, { policy, activeStreams: 0, usedAudioMs: 0 });
  }

  const statusOf = (record: GrantRecord | undefined, now: number): GrantStatus => {
    if (record === undefined) return "unknown_grant";
    if (record.policy.expiresAt !== null && now >= record.policy.expiresAt) return "grant_expired";
    if (record.usedAudioMs >= record.policy.audioQuotaMs) return "quota_exhausted";
    return "active";
  };

  return {
    status: (grantId, now) => statusOf(records.get(grantId), now),
    reserveStream(grantId, now) {
      const record = records.get(grantId);
      const status = statusOf(record, now);
      if (record === undefined || status !== "active") return { ok: false, code: status === "active" ? "unknown_grant" : status };
      if (record.activeStreams >= record.policy.maxConcurrentStreams) return { ok: false, code: "concurrency_limit" };
      record.activeStreams += 1;
      let released = false;
      return {
        ok: true,
        reservation: {
          expiresAt: record.policy.expiresAt,
          consumeAudio(durationMs) {
            if (released) return false;
            if (durationMs > 0) record.usedAudioMs = Math.min(record.policy.audioQuotaMs, record.usedAudioMs + durationMs);
            return record.usedAudioMs < record.policy.audioQuotaMs;
          },
          release() {
            if (released) return;
            released = true;
            record.activeStreams -= 1;
          },
        },
      };
    },
    policy: (grantId) => records.get(grantId)?.policy,
    usage(grantId) {
      const record = records.get(grantId);
      return record === undefined ? undefined : { activeStreams: record.activeStreams, usedAudioMs: record.usedAudioMs };
    },
  };
}
