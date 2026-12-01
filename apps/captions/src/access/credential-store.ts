/**
 * Stores the short-lived stream credential in `chrome.storage.session` (C-3, C-12).
 *
 * Session storage is kept in memory by the browser, cleared when the browser quits, and by
 * default is not readable by content scripts. Only the credential and its expiry are stored;
 * the access code is never stored. Stored values are validated on every read, and an invalid or
 * expired value is removed.
 */
import { MAX_STREAM_CREDENTIAL_LENGTH } from "@accessibility/core/speech-protocol";
import { z } from "zod";

export interface StoredCredential {
  readonly credential: string;
  /** Unix epoch milliseconds. */
  readonly expiresAt: number;
}

export const storedCredentialSchema = z.object({
  credential: z.string().min(1).max(MAX_STREAM_CREDENTIAL_LENGTH),
  expiresAt: z.number().int().positive(),
}) satisfies z.ZodType<StoredCredential>;

/** The subset of `chrome.storage.StorageArea` used here, so tests can supply a map. */
export interface KeyValueArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export const CREDENTIAL_STORAGE_KEY = "captions.streamCredential";

/**
 * A credential this close to expiry is treated as expired, so a stream is not started with a
 * credential that lapses before the gateway checks it.
 */
export const CREDENTIAL_EXPIRY_MARGIN_MS = 30_000;

export type CredentialRead =
  | { readonly kind: "valid"; readonly value: StoredCredential }
  | { readonly kind: "missing" }
  | { readonly kind: "expired" }
  | { readonly kind: "unavailable" };

export class CredentialStore {
  readonly #area: KeyValueArea;
  readonly #now: () => number;

  constructor(area: KeyValueArea, now: () => number) {
    this.#area = area;
    this.#now = now;
  }

  async read(): Promise<CredentialRead> {
    const items = await this.#area.get(CREDENTIAL_STORAGE_KEY);
    const raw = items[CREDENTIAL_STORAGE_KEY];
    if (raw === undefined) return { kind: "missing" };
    const parsed = storedCredentialSchema.safeParse(raw);
    if (!parsed.success) {
      await this.clear();
      return { kind: "missing" };
    }
    if (this.#now() >= parsed.data.expiresAt - CREDENTIAL_EXPIRY_MARGIN_MS) {
      await this.clear();
      return { kind: "expired" };
    }
    return { kind: "valid", value: parsed.data };
  }

  async save(value: StoredCredential): Promise<void> {
    await this.#area.set({ [CREDENTIAL_STORAGE_KEY]: storedCredentialSchema.parse(value) });
  }

  clear(): Promise<void> {
    return this.#area.remove(CREDENTIAL_STORAGE_KEY);
  }
}
