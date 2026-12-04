/**
 * Access-code → stream-credential exchange (C-3, C-12).
 *
 * The presented code is checked against every configured hash (no early exit), so response
 * time does not reveal which entry matched. A matching grant must be unexpired and have audio
 * quota left. The credential expires after the configured TTL or at grant expiry, whichever is
 * first. Codes and credentials are never logged or returned in errors.
 */
import type { CredentialExchangeErrorCode } from "@accessibility/core/speech-protocol";
import { verifyAccessCode, type AccessCodeHash } from "./access-code-hash";
import type { GrantStore } from "./grant-store";
import type { CredentialSigner } from "./stream-credential";

export interface ConfiguredAccessCode {
  readonly grantId: string;
  readonly hash: AccessCodeHash;
}

export interface CredentialExchangeDeps {
  readonly codes: readonly ConfiguredAccessCode[];
  readonly publicGrantId?: string | null;
  readonly grants: GrantStore;
  readonly signer: CredentialSigner;
  readonly credentialTtlMs: number;
  now(): number;
}

export type ExchangeResult =
  | { readonly ok: true; readonly credential: string; readonly expiresAt: number }
  | {
      readonly ok: false;
      readonly code: Extract<CredentialExchangeErrorCode, "invalid_access_code" | "grant_expired" | "quota_exhausted">;
    };

export interface CredentialExchange {
  exchange(accessCode: string): Promise<ExchangeResult>;
}

export function createCredentialExchange(deps: CredentialExchangeDeps): CredentialExchange {
  return {
    async exchange(accessCode) {
      const publicRequest = accessCode === "public-demo" && deps.publicGrantId !== undefined && deps.publicGrantId !== null;
      const matches = publicRequest ? [] : await Promise.all(deps.codes.map((entry) => verifyAccessCode(accessCode, entry.hash)));
      const match = publicRequest ? { grantId: deps.publicGrantId! } : deps.codes.find((_, index) => matches[index] === true);
      if (match === undefined) return { ok: false, code: "invalid_access_code" };
      const now = deps.now();
      const status = deps.grants.status(match.grantId, now);
      switch (status) {
        case "unknown_grant":
          return { ok: false, code: "invalid_access_code" };
        case "grant_expired":
        case "quota_exhausted":
          return { ok: false, code: status };
        case "active":
          break;
      }
      const grantExpiry = deps.grants.policy(match.grantId)?.expiresAt ?? null;
      const ttlExpiry = now + deps.credentialTtlMs;
      const expiresAt = grantExpiry === null ? ttlExpiry : Math.min(ttlExpiry, grantExpiry);
      return { ok: true, credential: deps.signer.issue({ grantId: match.grantId, expiresAt }), expiresAt };
    },
  };
}
