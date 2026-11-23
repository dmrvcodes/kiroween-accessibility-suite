/**
 * Stream admission port (C-3, C-12). Task 6 implements it with short-lived credentials,
 * hashed grants, per-grant concurrency and audio quota. Task 5 only defines the seam.
 */

export interface StreamAuthorizationRequest {
  /** Already checked against the origin allowlist. */
  readonly origin: string;
  readonly sessionId: string;
}

export interface StreamLease {
  /** Optional per-grant cap; the gateway uses the smaller of this and its own limit. */
  readonly maxSessionMs?: number;
  /** Releases reserved grant capacity. Called exactly once by the gateway. */
  release(): void;
}

export type StreamAuthorization =
  | { readonly ok: true; readonly lease: StreamLease }
  | { readonly ok: false; readonly code: "unauthorized"; readonly message: string };

export interface StreamAuthorizer {
  authorize(request: StreamAuthorizationRequest): Promise<StreamAuthorization>;
}

/**
 * DEVELOPMENT ONLY. Admits every stream from an allowed origin without a credential.
 * Refuses to be created for a production gateway, so a hosted gateway cannot run without
 * the Task 6 grant authorizer.
 */
export function createDevAllowAllAuthorizer(options: { readonly production: boolean }): StreamAuthorizer {
  if (options.production) {
    throw new Error("The allow-all stream authorizer is development-only and cannot run with NODE_ENV=production.");
  }
  return {
    async authorize() {
      return { ok: true, lease: { release() {} } };
    },
  };
}
