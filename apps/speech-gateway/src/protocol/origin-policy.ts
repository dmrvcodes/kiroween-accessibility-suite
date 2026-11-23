/**
 * WebSocket origin allowlist (C-3, C-12). Only Chrome/Edge extension origins may stream.
 * Web pages, missing origins and malformed extension origins are rejected.
 *
 * - With configured IDs: exactly `chrome-extension://<id>` for one of them.
 * - With no IDs (development only; `loadConfig` refuses this in production): any
 *   well-formed `chrome-extension://<32 a–p characters>` origin.
 *
 * An origin header is a browser-enforced signal, not authentication: non-browser clients can
 * forge it. Task 6 credentials provide authentication.
 */
import { EXTENSION_ID_PATTERN } from "../config";

export type OriginPolicy = (origin: string | undefined) => boolean;

const EXTENSION_ORIGIN = /^chrome-extension:\/\/([a-p]{32})$/;

export function createOriginPolicy(allowedExtensionIds: readonly string[]): OriginPolicy {
  for (const id of allowedExtensionIds) {
    if (!EXTENSION_ID_PATTERN.test(id)) throw new RangeError("Allowed extension IDs must be 32 characters a–p.");
  }
  const allowed = new Set(allowedExtensionIds);
  return (origin) => {
    if (origin === undefined) return false;
    const match = EXTENSION_ORIGIN.exec(origin);
    const id = match?.[1];
    if (id === undefined) return false;
    return allowed.size === 0 || allowed.has(id);
  };
}
