/**
 * Stream admission port (C-3, C-12). `createGrantAuthorizer` (grant-authorizer.ts) is the real
 * implementation; the allow-all authorizer below exists only for explicit local protocol work.
 */

export interface StreamAuthorizationRequest {
  /** Already checked against the origin allowlist. */
  readonly origin: string;
  readonly sessionId: string;
  /** `stream.configure.credential`, if the client sent one. Never log it. */
  readonly credential: string | undefined;
}

export interface StreamLease {
  /** Optional per-grant cap; the gateway uses the smaller of this and its own limit. */
  readonly maxSessionMs?: number;
  /**
   * Counts received audio against the grant quota. Returns false when the quota is used up;
   * the gateway then ends the stream with `quota_exhausted`.
   */
  consumeAudio(durationMs: number): boolean;
  /** Releases reserved grant capacity. Called exactly once by the gateway. */
  release(): void;
}

export type StreamAuthorizationFailureCode = "unauthorized" | "concurrency_limit" | "quota_exhausted";

export type StreamAuthorization =
  | { readonly ok: true; readonly lease: StreamLease }
  | { readonly ok: false; readonly code: StreamAuthorizationFailureCode; readonly message: string };

export interface StreamAuthorizer {
  authorize(request: StreamAuthorizationRequest): Promise<StreamAuthorization>;
}

/**
 * DEVELOPMENT ONLY. Admits every stream from an allowed origin without a credential. Enabled
 * only by `SPEECH_GATEWAY_DEV_ALLOW_ALL=true`, and refuses to be created for a production gateway.
 */
export function createDevAllowAllAuthorizer(options: { readonly production: boolean }): StreamAuthorizer {
  if (options.production) {
    throw new Error("The allow-all stream authorizer is development-only and cannot run with NODE_ENV=production.");
  }
  return {
    async authorize() {
      return { ok: true, lease: { consumeAudio: () => true, release() {} } };
    },
  };
}
