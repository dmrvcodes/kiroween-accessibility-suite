/**
 * Builds stream admission and the access-code exchange from configuration (C-3, C-12).
 *
 * - `grants` mode: one in-memory grant per configured access-code hash, a credential signer,
 *   the grant authorizer and the exchange. Without `SPEECH_GATEWAY_CREDENTIAL_SECRET` (allowed
 *   only outside production) the signing key is random per process, so a restart invalidates
 *   every issued credential. Counters always reset on restart (no server persistence in the MVP).
 * - `dev-allow-all` mode: no exchange; every stream from an allowed origin is admitted.
 */
import { randomBytes } from "node:crypto";
import type { GatewayConfig } from "../config";
import { parseAccessCodeHash } from "./access-code-hash";
import { createCredentialExchange, type ConfiguredAccessCode, type CredentialExchange } from "./credential-exchange";
import { createGrantAuthorizer } from "./grant-authorizer";
import { createInMemoryGrantStore, grantIdFor, type GrantStore } from "./grant-store";
import { createRateLimiter, type RateLimiter } from "./rate-limiter";
import { createDevAllowAllAuthorizer, type StreamAuthorizer } from "./stream-authorizer";
import { createCredentialSigner, MIN_CREDENTIAL_SECRET_BYTES } from "./stream-credential";

export interface CredentialEndpoint {
  readonly exchange: CredentialExchange;
  readonly rateLimiter: RateLimiter;
  readonly publicDemo?: boolean;
}

export interface GatewayAccess {
  readonly mode: GatewayConfig["access"]["mode"];
  readonly authorizer: StreamAuthorizer;
  /** Null in dev-allow-all mode. */
  readonly credentials: CredentialEndpoint | null;
  readonly grants: GrantStore | null;
  /** True when credentials are signed with a per-process random key. */
  readonly ephemeralSecret: boolean;
}

export function createGatewayAccess(config: GatewayConfig, now: () => number): GatewayAccess {
  const { access } = config;
  if (access.mode === "dev-allow-all") {
    return {
      mode: access.mode,
      authorizer: createDevAllowAllAuthorizer({ production: config.production }),
      credentials: null,
      grants: null,
      ephemeralSecret: false,
    };
  }
  if (config.production && access.credentialSecret === null) {
    throw new Error("A production gateway needs a configured credential secret.");
  }
  const codes: ConfiguredAccessCode[] = access.accessCodeHashes.map((encoded) => {
    const hash = parseAccessCodeHash(encoded);
    if (hash === null) throw new Error("An access-code hash is malformed.");
    return { grantId: grantIdFor(encoded), hash };
  });
  const publicGrantId = access.publicDemo ? "public-demo" : null;
  const grants = createInMemoryGrantStore([
    ...codes.map(({ grantId }) => ({ id: grantId, ...access.grant })),
    ...(publicGrantId === null ? [] : [{ id: publicGrantId, ...access.grant }]),
  ]);
  const secret =
    access.credentialSecret === null ? randomBytes(MIN_CREDENTIAL_SECRET_BYTES) : Buffer.from(access.credentialSecret, "utf8");
  const signer = createCredentialSigner(secret);
  return {
    mode: access.mode,
    authorizer: createGrantAuthorizer({ signer, grants, now }),
    credentials: {
      exchange: createCredentialExchange({ codes, publicGrantId, grants, signer, credentialTtlMs: access.credentialTtlMs, now }),
      rateLimiter: createRateLimiter({ perMinute: access.exchangeAttemptsPerMinute, burst: access.exchangeBurst }),
      publicDemo: access.publicDemo === true,
    },
    grants,
    ephemeralSecret: access.credentialSecret === null,
  };
}
