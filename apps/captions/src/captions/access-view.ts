/**
 * Pure presentation logic for caption access (C-1, C-3): status text and actionable messages
 * for each typed access failure. No code or credential ever reaches this module.
 */
import type { AccessFailureCode, AccessView } from "../access/access-state";

/**
 * Status while a sleeping caption service starts (Task 15.c, C-3), for Unlock and for Start.
 * User-facing text says "caption service", never "gateway".
 */
export const CAPTION_SERVICE_STARTING_TEXT = "Starting the caption service. This can take up to a minute.";

const ACCESS_FAILURE_TEXT: Readonly<Record<AccessFailureCode, string>> = {
  invalid_access_code: "That access code was not accepted. Check the code from your invitation and enter it again.",
  grant_expired: "This access code has expired. Ask the project team for a new code.",
  quota_exhausted: "This access code has used all of its caption time. Ask the project team for a new code.",
  rate_limited: "Too many access code attempts. Wait one minute, then enter the code again.",
  // The panel keeps the typed code after this failure, so retrying is one Unlock activation (C-3).
  gateway_unreachable:
    "Captions could not reach the caption service. It may be starting after a quiet period: wait a minute, then choose Unlock captions again.",
  exchange_rejected: "The caption service refused this request. Update Captions, then enter the code again.",
  invalid_response: "The caption service sent an unexpected reply. Enter the code again; if this repeats, update Captions.",
  credential_expired: "Your caption access has expired. Enter the access code again to continue.",
  credential_rejected: "The caption service no longer accepts your caption access. Enter the access code again.",
  access_initialization_failed:
    "Captions could not check temporary access in browser storage. Enter the access code again; if this repeats, reopen Captions.",
};

export function accessFailureText(code: AccessFailureCode): string {
  return ACCESS_FAILURE_TEXT[code];
}

/** True when Start can proceed without asking for the code first. */
export function hasAccess(view: AccessView | null, now: number): boolean {
  return view !== null && view.status === "ready" && view.expiresAt > now;
}

export function accessStatusText(view: AccessView | null, now: number, formatTime: (epochMs: number) => string): string {
  if (view === null) return "Checking caption access.";
  switch (view.status) {
    case "exchanging":
      return view.waking === true ? CAPTION_SERVICE_STARTING_TEXT : "Checking the access code.";
    case "ready":
      return view.expiresAt > now
        ? `Caption access is active until ${formatTime(view.expiresAt)}.`
        : "Your caption access has expired. Enter the access code again to continue.";
    case "none":
      return view.reason === null ? "Enter your access code to use captions." : accessFailureText(view.reason);
  }
}

/** The error to attach to the access-code field, or null when the last attempt did not fail. */
export function accessFieldError(view: AccessView | null): string | null {
  if (view === null || view.status !== "none" || view.reason === null) return null;
  return accessFailureText(view.reason);
}
