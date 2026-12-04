/**
 * Pure presentation logic for the side panel: textual session status (C-6) and actionable
 * messages for terminal reasons (C-1). Typed failures become user-facing text only here.
 */
import type { SessionSnapshot } from "../protocol/runtime-messages";
import type { CaptionFailureCode, SessionState, TerminalReason } from "../session/session-state";
import { CAPTION_SERVICE_STARTING_TEXT } from "./access-view";

export interface Notice {
  readonly severity: "error" | "info";
  readonly text: string;
}

export function statusText(state: SessionState): string {
  switch (state.phase) {
    case "stopped":
      return "Stopped. Captions is not capturing audio.";
    case "requesting":
      return state.waking === true ? CAPTION_SERVICE_STARTING_TEXT : "Starting: requesting access to this tab's audio.";
    case "connecting":
      return "Starting: connecting to the caption service.";
    case "streaming":
      return "Active: capturing this tab's audio and showing captions.";
    case "reconnecting":
      return "Reconnecting: captions is trying to restore the caption connection.";
    case "stopping":
      return "Stopping: releasing tab audio and closing the connection.";
    case "failed":
      return "Captions stopped with an error and is finishing cleanup.";
  }
}

const FAILURE_TEXT: Readonly<Record<CaptionFailureCode, string>> = {
  capture_denied:
    "Chrome did not allow Captions to capture this tab. Click the Captions button in the browser toolbar while viewing the tab you want captioned, then choose Start captions again.",
  unsupported_tab:
    "This tab cannot be captured. Switch to a supported lesson or media tab, click the Captions toolbar button there, then choose Start captions.",
  capture_unavailable:
    "This tab's audio is not available. Another extension or capture may be using it. End the other capture, then choose Start captions again.",
  // Also covers a ready timeout, gateway ends without their own code, such as the session
  // duration limit (Task 15.b), and a wake wait that ran out before the service answered (15.c).
  socket_failed:
    "Captions lost or could not open its connection to the caption service, so capture stopped. The service may be starting after a quiet period: wait a minute, then choose Start captions again.",
  protocol_mismatch:
    "Captions and the caption service use different protocol versions, so capture was stopped. Update Captions to the latest version, then choose Start captions again.",
  startup_failed: "Captions could not start, so nothing is being captured. Choose Start captions to try again.",
  cleanup_failed:
    "Captions stopped, but some capture resources may not have been released. Reload the extension to make sure capture has ended.",
  credential_required:
    "Captions needs your access code before it can start. Enter the access code in Caption access, then choose Start captions.",
  unauthorized:
    "The caption service did not accept your caption access, so nothing was captured. Enter the access code again, then choose Start captions.",
  quota_exhausted:
    "This access code has used all of its caption time, so capture was stopped. Ask the project team for a new code.",
  concurrency_limit:
    "This access code is already captioning in another tab or browser. Stop that session, then choose Start captions again.",
  gateway_busy:
    "The caption service is busy with other sessions, so capture was stopped. Wait a minute, then choose Start captions again.",
  reconnect_exhausted:
    "Captions lost the connection to the caption service and could not restore it, so capture was stopped. Your finalized captions are kept. Check your network, then choose Start captions to begin a new session.",
};

const PUBLIC_DEMO_FAILURE_TEXT: Partial<Record<CaptionFailureCode, string>> = {
  credential_required: "Captions could not get demo access. Choose Start captions to try again.",
  unauthorized: "The caption service did not accept demo access. Choose Start captions to try again.",
  quota_exhausted: "The caption demo has reached its usage limit. Please try again later.",
  concurrency_limit: "Another person is captioning right now. Please try again in a few minutes.",
};

export function terminalNotice(reason: TerminalReason | null, publicDemo = false): Notice | null {
  if (reason === null) return null;
  switch (reason.kind) {
    case "user_stop":
      return null;
    case "tab_closed":
      return { severity: "info", text: "Captions stopped because the captured tab was closed." };
    case "capture_ended":
      return {
        severity: "info",
        text: "Captions stopped because the browser ended tab capture. Choose Start captions to begin a new session.",
      };
    case "error":
      return {
        severity: "error",
        text: (publicDemo ? PUBLIC_DEMO_FAILURE_TEXT[reason.failure.code] : undefined) ?? FAILURE_TEXT[reason.failure.code],
      };
  }
}

export type PhaseTone = "neutral" | "progress" | "live" | "warning" | "danger";

/** Short header badge for the session phase (C-6). The tone picks colour and icon shape; the label is the meaning. */
export interface PhaseBadge {
  readonly label: string;
  readonly tone: PhaseTone;
}

export function phaseBadge(state: SessionState | null): PhaseBadge {
  if (state === null) return { label: "Connecting", tone: "progress" };
  switch (state.phase) {
    case "stopped":
      return state.reason?.kind === "error" ? { label: "Stopped — error", tone: "danger" } : { label: "Off", tone: "neutral" };
    case "requesting":
      return state.waking === true ? { label: "Waking service", tone: "progress" } : { label: "Starting", tone: "progress" };
    case "connecting":
      return { label: "Starting", tone: "progress" };
    case "streaming":
      return { label: "Live", tone: "live" };
    case "reconnecting":
      return { label: "Reconnecting", tone: "warning" };
    case "stopping":
      return { label: "Stopping", tone: "progress" };
    case "failed":
      return { label: "Stopped — error", tone: "danger" };
  }
}

export function canStart(state: SessionState): boolean {
  return state.phase === "stopped";
}

/** Returns the session ID Stop applies to, or null when Stop is not available. */
export function stoppableSessionId(state: SessionState): string | null {
  return state.phase === "requesting" ||
    state.phase === "connecting" ||
    state.phase === "streaming" ||
    state.phase === "reconnecting"
    ? state.sessionId
    : null;
}

/**
 * Merges a new snapshot into the panel view. A fresh coordinator (after a service-worker
 * restart) reports `stopped` with no reason; keep the last stopped view so a failure message
 * or finished transcript does not disappear without user action.
 */
export function mergeSnapshot(previous: SessionSnapshot | null, next: SessionSnapshot): SessionSnapshot {
  if (
    previous !== null &&
    previous.state.phase === "stopped" &&
    next.state.phase === "stopped" &&
    next.state.reason === null &&
    next.transcript.sessionId === null
  ) {
    return previous;
  }
  return next;
}
