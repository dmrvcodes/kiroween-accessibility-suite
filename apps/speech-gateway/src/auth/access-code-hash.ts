/**
 * Access-code hashing (C-12). The gateway configuration holds only these hashes, never codes.
 *
 * Encoding: `scrypt:<log2 N>:<r>:<p>:<salt base64url>:<key base64url>`. The separators are
 * colons so the value can be pasted into a shell or `.env` file without `$` expansion, and
 * base64url never contains `:` or `,` (the list separator in `SPEECH_GATEWAY_ACCESS_CODE_HASHES`).
 *
 * scrypt is memory-hard and salted, so a leaked configuration does not reveal codes cheaply and
 * equal codes do not produce equal hashes. Verification derives the key with the stored
 * parameters and compares in constant time.
 */
import { randomBytes, randomInt, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

export interface ScryptParams {
  /** log2 of the CPU/memory cost N. */
  readonly log2N: number;
  readonly r: number;
  readonly p: number;
}

/** About 32 MiB and tens of milliseconds per verification on a laptop. */
export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { log2N: 15, r: 8, p: 1 };

const KEY_BYTES = 32;
const SALT_BYTES = 16;
const PREFIX = "scrypt";
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface AccessCodeHash {
  readonly params: ScryptParams;
  readonly salt: Buffer;
  readonly key: Buffer;
}

/** Parses an encoded hash; returns null for anything malformed or outside safe parameter bounds. */
export function parseAccessCodeHash(encoded: string): AccessCodeHash | null {
  const parts = encoded.split(":");
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;
  const [, log2NText, rText, pText, saltText, keyText] = parts;
  const log2N = Number(log2NText);
  const r = Number(rText);
  const p = Number(pText);
  if (![log2N, r, p].every(Number.isInteger)) return null;
  // Lower bounds keep tests fast; upper bounds stop a configuration from exhausting memory.
  if (log2N < 1 || log2N > 20 || r < 1 || r > 32 || p < 1 || p > 16) return null;
  if (saltText === undefined || keyText === undefined || !BASE64URL.test(saltText) || !BASE64URL.test(keyText)) return null;
  const salt = Buffer.from(saltText, "base64url");
  const key = Buffer.from(keyText, "base64url");
  if (salt.length < SALT_BYTES || key.length !== KEY_BYTES) return null;
  return { params: { log2N, r, p }, salt, key };
}

function derive(code: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const N = 2 ** params.log2N;
  const options: ScryptOptions = { N, r: params.r, p: params.p, maxmem: 256 * N * params.r + 1024 * 1024 };
  return new Promise((resolve, reject) => {
    scrypt(code.normalize("NFC"), salt, KEY_BYTES, options, (error, key) => (error === null ? resolve(key) : reject(error)));
  });
}

export async function hashAccessCode(code: string, params: ScryptParams = DEFAULT_SCRYPT_PARAMS): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(code, salt, params);
  return [PREFIX, params.log2N, params.r, params.p, salt.toString("base64url"), key.toString("base64url")].join(":");
}

export async function verifyAccessCode(code: string, hash: AccessCodeHash): Promise<boolean> {
  const candidate = await derive(code, hash.salt, hash.params);
  return timingSafeEqual(candidate, hash.key);
}

/**
 * A random, typeable access code: 24 unbiased characters from a 31-symbol alphabet without
 * look-alikes (about 118 bits), grouped as `xxxxxx-xxxxxx-xxxxxx-xxxxxx`.
 */
export function generateAccessCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const chars = Array.from({ length: 24 }, () => alphabet.charAt(randomInt(alphabet.length))).join("");
  return chars.match(/.{6}/g)?.join("-") ?? chars;
}
