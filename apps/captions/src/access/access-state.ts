/**
 * Caption access state shown to the side panel (C-1, C-3). It never contains the access code
 * or the credential: only whether a usable credential exists, until when, and why not.
 */

/** Why no usable credential exists. User-facing text is derived in `access-view.ts`. */
export const ACCESS_FAILURE_CODES = [
  "invalid_access_code",
  "grant_expired",
  "quota_exhausted",
  "rate_limited",
  "gateway_unreachable",
  "exchange_rejected",
  "invalid_response",
  /** The stored credential reached its expiry. */
  "credential_expired",
  /** The gateway refused the stored credential when a stream started. */
  "credential_rejected",
  /** The panel could not verify temporary access during its bounded startup check. */
  "access_initialization_failed",
] as const;
export type AccessFailureCode = (typeof ACCESS_FAILURE_CODES)[number];

export type AccessView =
  | { readonly status: "none"; readonly reason: AccessFailureCode | null }
  | {
      readonly status: "exchanging";
      /** The caption service did not answer its first health check and is starting (Task 15.c). */
      readonly waking?: boolean | undefined;
    }
  | { readonly status: "ready"; readonly expiresAt: number };

export const INITIAL_ACCESS_VIEW: AccessView = { status: "none", reason: null };
