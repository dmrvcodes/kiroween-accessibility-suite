/**
 * Exchanges the user's access code for a short-lived stream credential (C-3).
 *
 * The response is validated with the shared Zod schema before use. Failures become typed
 * `AccessFailureCode`s; diagnostics name the HTTP status or error kind only, never the code,
 * the response body or the credential.
 */
import {
  credentialExchangeErrorSchema,
  credentialExchangeResponseSchema,
  type CredentialExchangeRequest,
} from "@accessibility/core/speech-protocol";
import type { AccessFailureCode } from "./access-state";

export type FetchLike = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  readonly status: number;
  json(): Promise<unknown>;
}>;

export type ExchangeOutcome =
  | { readonly ok: true; readonly credential: string; readonly expiresAt: number }
  | { readonly ok: false; readonly code: AccessFailureCode; readonly diagnostic: string };

export interface ExchangeClientOptions {
  readonly url: string;
  readonly fetch: FetchLike;
  readonly timeoutMs: number;
}

export async function exchangeAccessCode(options: ExchangeClientOptions, accessCode: string): Promise<ExchangeOutcome> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), options.timeoutMs);
  let status: number;
  let body: unknown;
  try {
    const request: CredentialExchangeRequest = { accessCode };
    const response = await options.fetch(options.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: abort.signal,
    });
    status = response.status;
    try {
      body = await response.json();
    } catch (cause: unknown) {
      return { ok: false, code: "invalid_response", diagnostic: `Gateway returned a non-JSON response (HTTP ${status}, ${errorName(cause)}).` };
    }
  } catch (cause: unknown) {
    return { ok: false, code: "gateway_unreachable", diagnostic: `Credential request failed (${errorName(cause)}).` };
  } finally {
    clearTimeout(timer);
  }

  if (status === 201 || status === 200) {
    const parsed = credentialExchangeResponseSchema.safeParse(body);
    if (!parsed.success) return { ok: false, code: "invalid_response", diagnostic: `Gateway returned an invalid credential response (HTTP ${status}).` };
    return { ok: true, credential: parsed.data.credential, expiresAt: parsed.data.expiresAt };
  }
  const error = credentialExchangeErrorSchema.safeParse(body);
  if (!error.success) return { ok: false, code: "invalid_response", diagnostic: `Gateway returned an unexpected error (HTTP ${status}).` };
  const code = error.data.error.code;
  const diagnostic = `Gateway rejected the access code exchange: ${code} (HTTP ${status}).`;
  switch (code) {
    case "invalid_access_code":
    case "grant_expired":
    case "quota_exhausted":
    case "rate_limited":
      return { ok: false, code, diagnostic };
    case "invalid_request":
    case "origin_not_allowed":
      return { ok: false, code: "exchange_rejected", diagnostic };
  }
}

function errorName(cause: unknown): string {
  return cause instanceof Error ? cause.name : "unknown error";
}
