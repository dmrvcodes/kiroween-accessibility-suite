/**
 * Grant-backed stream admission (C-3, C-12).
 *
 * Verifies the stream credential, then reserves one stream slot of its grant. Verification and
 * reservation run synchronously in one call (no await in between), so parallel admissions for
 * one grant cannot both take its last slot. Rejections are typed:
 * - missing, malformed, tampered or expired credential, unknown or expired grant: `unauthorized`;
 * - every stream slot of the grant in use: `concurrency_limit`;
 * - audio quota used up: `quota_exhausted`.
 * Messages are generic and never echo the credential.
 */
import type { StreamAuthorizer } from "./stream-authorizer";
import type { CredentialSigner } from "./stream-credential";
import type { GrantStore } from "./grant-store";

export interface GrantAuthorizerDeps {
  readonly signer: CredentialSigner;
  readonly grants: GrantStore;
  /** Unix epoch milliseconds. */
  now(): number;
}

export function createGrantAuthorizer({ signer, grants, now }: GrantAuthorizerDeps): StreamAuthorizer {
  return {
    async authorize({ credential }) {
      if (credential === undefined) {
        return { ok: false, code: "unauthorized", message: "A stream credential is required." };
      }
      const at = now();
      const verdict = signer.verify(credential, at);
      if (!verdict.ok) {
        return {
          ok: false,
          code: "unauthorized",
          message: verdict.reason === "expired" ? "The stream credential has expired." : "The stream credential is invalid.",
        };
      }
      const reserved = grants.reserveStream(verdict.claims.grantId, at);
      if (!reserved.ok) {
        switch (reserved.code) {
          case "concurrency_limit":
            return { ok: false, code: "concurrency_limit", message: "This access grant is already streaming at its limit." };
          case "quota_exhausted":
            return { ok: false, code: "quota_exhausted", message: "This access grant has used its audio quota." };
          case "grant_expired":
            return { ok: false, code: "unauthorized", message: "The access grant has expired." };
          case "unknown_grant":
            return { ok: false, code: "unauthorized", message: "The stream credential is invalid." };
        }
      }
      const { reservation } = reserved;
      const expiresAt = reservation.expiresAt;
      return {
        ok: true,
        lease: {
          // A stream ends when its grant expires (architecture: "stop the upstream stream when
          // its grant expires"). Credential expiry is checked at admission only, so a stream
          // that started with a valid credential is not cut off when that credential lapses.
          ...(expiresAt === null ? {} : { maxSessionMs: Math.max(0, expiresAt - at) }),
          consumeAudio: (durationMs) => reservation.consumeAudio(durationMs),
          release: () => reservation.release(),
        },
      };
    },
  };
}
