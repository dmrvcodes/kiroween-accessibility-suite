/**
 * Short-lived stream credentials (C-3, C-12).
 *
 * Format: `sc1.<payload base64url>.<HMAC-SHA256 base64url>`, where the MAC covers
 * `sc1.<payload base64url>` and the payload is JSON `{ g, exp, n }`:
 * - `g`: grant ID (a hash of the configured access-code hash, never the code);
 * - `exp`: expiry, Unix epoch milliseconds;
 * - `n`: random nonce, so two credentials for one grant differ.
 *
 * The MAC is checked in constant time before the payload is parsed. A credential is a bearer
 * token: it must never be logged, echoed in an error, or stored beyond its expiry.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const VERSION = "sc1";
const MAC_BYTES = 32;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const payloadSchema = z.object({
  g: z.string().min(1).max(128),
  exp: z.number().int().positive(),
  n: z.string().min(1).max(64),
});

export interface CredentialClaims {
  readonly grantId: string;
  readonly expiresAt: number;
}

export type CredentialVerdict =
  | { readonly ok: true; readonly claims: CredentialClaims }
  | { readonly ok: false; readonly reason: "malformed" | "bad_signature" | "expired" };

export interface CredentialSigner {
  issue(claims: CredentialClaims): string;
  /** `now` is Unix epoch milliseconds; a credential is expired at `now >= expiresAt`. */
  verify(credential: string, now: number): CredentialVerdict;
}

/** Minimum HMAC key length in bytes. */
export const MIN_CREDENTIAL_SECRET_BYTES = 32;

export function createCredentialSigner(secret: Uint8Array): CredentialSigner {
  if (secret.byteLength < MIN_CREDENTIAL_SECRET_BYTES) {
    throw new RangeError(`The credential secret must be at least ${MIN_CREDENTIAL_SECRET_BYTES} bytes.`);
  }
  const key = Buffer.from(secret);
  const mac = (signed: string): Buffer => createHmac("sha256", key).update(signed, "utf8").digest();

  return {
    issue({ grantId, expiresAt }) {
      const payload = Buffer.from(
        JSON.stringify({ g: grantId, exp: expiresAt, n: randomBytes(12).toString("base64url") }),
        "utf8",
      ).toString("base64url");
      const signed = `${VERSION}.${payload}`;
      return `${signed}.${mac(signed).toString("base64url")}`;
    },
    verify(credential, now) {
      const parts = credential.split(".");
      if (parts.length !== 3 || parts[0] !== VERSION) return { ok: false, reason: "malformed" };
      const [, payload, signature] = parts;
      if (payload === undefined || signature === undefined || !BASE64URL.test(payload) || !BASE64URL.test(signature)) {
        return { ok: false, reason: "malformed" };
      }
      const presented = Buffer.from(signature, "base64url");
      const expected = mac(`${VERSION}.${payload}`);
      if (presented.length !== MAC_BYTES || !timingSafeEqual(presented, expected)) {
        return { ok: false, reason: "bad_signature" };
      }
      let json: unknown;
      try {
        json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      } catch {
        // Only reachable with a valid MAC, i.e. a signer bug; the payload text is not reported.
        return { ok: false, reason: "malformed" };
      }
      const parsed = payloadSchema.safeParse(json);
      if (!parsed.success) return { ok: false, reason: "malformed" };
      if (now >= parsed.data.exp) return { ok: false, reason: "expired" };
      return { ok: true, claims: { grantId: parsed.data.g, expiresAt: parsed.data.exp } };
    },
  };
}
