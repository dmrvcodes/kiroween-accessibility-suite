/**
 * Capture lifecycle model (C-1, C-2).
 *
 * The reducer is pure and framework-free. Every event carries the session ID it was
 * produced for; an event for any other session returns the *same* state object, so
 * a stale async handler can never mutate a newer session.
 */

/** Stable, serializable failure codes. User-facing text is derived from the code in the UI layer. */
export type CaptionFailureCode =
  | "capture_denied"
  | "unsupported_tab"
  | "capture_unavailable"
  | "socket_failed"
  /** The gateway speaks a different protocol version (or rejected ours). */
  | "protocol_mismatch"
  | "startup_failed"
  | "cleanup_failed"
  /** No valid stream credential is stored; the user must enter the access code (Task 6). */
  | "credential_required"
  /** The gateway rejected the credential (invalid or expired) or its grant expired. */
  | "unauthorized"
  /** The access grant has used its audio quota. */
  | "quota_exhausted"
  /** The access grant is already streaming at its concurrency limit. */
  | "concurrency_limit"
  /** The gateway process is at its overall stream limit. */
  | "gateway_busy"
  /** The gateway stream was lost and the bounded reconnect policy ran out (Task 10). */
  | "reconnect_exhausted";

export interface CaptionFailure {
  readonly code: CaptionFailureCode;
  /** Safe diagnostic text. Never contains audio, credentials or transcript content. */
  readonly diagnostic: string;
}

/** Typed error used at adapter boundaries. Converted to a `CaptionFailure` once, near the coordinator. */
export class CaptionsError extends Error {
  readonly code: CaptionFailureCode;

  constructor(code: CaptionFailureCode, diagnostic: string, options?: { readonly cause?: unknown }) {
    super(diagnostic, options);
    this.name = "CaptionsError";
    this.code = code;
  }

  toFailure(): CaptionFailure {
    return { code: this.code, diagnostic: this.message };
  }
}

export type TerminalReason =
  | { readonly kind: "user_stop" }
  | { readonly kind: "tab_closed" }
  | { readonly kind: "capture_ended" }
  | { readonly kind: "error"; readonly failure: CaptionFailure };

export type SessionState =
  | { readonly phase: "stopped"; readonly reason: TerminalReason | null }
  | {
      readonly phase: "requesting";
      readonly sessionId: string;
      readonly tabId: number;
      /** The caption service did not answer its first health check and is starting (Task 15.c). */
      readonly waking?: boolean | undefined;
    }
  | { readonly phase: "connecting"; readonly sessionId: string; readonly tabId: number }
  | { readonly phase: "streaming"; readonly sessionId: string; readonly tabId: number }
  /** Capture continues while the offscreen document runs the bounded reconnect policy (Task 10). */
  | { readonly phase: "reconnecting"; readonly sessionId: string; readonly tabId: number }
  | {
      readonly phase: "stopping";
      readonly sessionId: string;
      readonly tabId: number;
      readonly reason: TerminalReason;
    }
  /** Capture has failed and cleanup is still in progress. It cannot start another session yet. */
  | {
      readonly phase: "failed";
      readonly sessionId: string;
      readonly tabId: number;
      readonly reason: Extract<TerminalReason, { readonly kind: "error" }>;
    };

export type SessionEvent =
  | { readonly type: "start_requested"; readonly sessionId: string; readonly tabId: number }
  | { readonly type: "gateway_waking"; readonly sessionId: string }
  | { readonly type: "stream_id_obtained"; readonly sessionId: string }
  | { readonly type: "streaming_started"; readonly sessionId: string }
  | { readonly type: "connection_lost"; readonly sessionId: string }
  | { readonly type: "reconnected"; readonly sessionId: string }
  | {
      readonly type: "failure_detected";
      readonly sessionId: string;
      readonly failure: CaptionFailure;
    }
  | { readonly type: "stop_requested"; readonly sessionId: string; readonly reason: TerminalReason }
  | { readonly type: "cleanup_timed_out"; readonly sessionId: string; readonly failure: CaptionFailure }
  | {
      readonly type: "cleanup_completed";
      readonly sessionId: string;
      readonly cleanupFailure: CaptionFailure | null;
    };

export const INITIAL_SESSION_STATE: SessionState = { phase: "stopped", reason: null };

export type ActiveSessionState = Exclude<SessionState, { phase: "stopped" }>;

export function isSessionActive(state: SessionState): state is ActiveSessionState {
  return state.phase !== "stopped";
}

export function reduceSession(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case "start_requested":
      if (state.phase !== "stopped") return state;
      return { phase: "requesting", sessionId: event.sessionId, tabId: event.tabId };

    case "gateway_waking":
      if (state.phase !== "requesting" || state.sessionId !== event.sessionId || state.waking === true) return state;
      return { phase: "requesting", sessionId: state.sessionId, tabId: state.tabId, waking: true };

    case "stream_id_obtained":
      if (state.phase !== "requesting" || state.sessionId !== event.sessionId) return state;
      return { phase: "connecting", sessionId: state.sessionId, tabId: state.tabId };

    case "streaming_started":
      if (state.phase !== "connecting" || state.sessionId !== event.sessionId) return state;
      return { phase: "streaming", sessionId: state.sessionId, tabId: state.tabId };

    case "connection_lost":
      if (state.phase !== "streaming" || state.sessionId !== event.sessionId) return state;
      return { phase: "reconnecting", sessionId: state.sessionId, tabId: state.tabId };

    case "reconnected":
      if (state.phase !== "reconnecting" || state.sessionId !== event.sessionId) return state;
      return { phase: "streaming", sessionId: state.sessionId, tabId: state.tabId };

    case "failure_detected":
      if (
        (state.phase !== "requesting" &&
          state.phase !== "connecting" &&
          state.phase !== "streaming" &&
          state.phase !== "reconnecting") ||
        state.sessionId !== event.sessionId
      ) {
        return state;
      }
      return {
        phase: "failed",
        sessionId: state.sessionId,
        tabId: state.tabId,
        reason: { kind: "error", failure: event.failure },
      };

    case "stop_requested":
      // Idempotent: a second Stop in `stopping` or `stopped` keeps the first reason.
      if (
        (state.phase !== "requesting" &&
          state.phase !== "connecting" &&
          state.phase !== "streaming" &&
          state.phase !== "reconnecting") ||
        state.sessionId !== event.sessionId
      ) {
        return state;
      }
      return { phase: "stopping", sessionId: state.sessionId, tabId: state.tabId, reason: event.reason };

    case "cleanup_timed_out":
      if (state.phase !== "stopping" || state.sessionId !== event.sessionId) return state;
      return {
        phase: "failed",
        sessionId: state.sessionId,
        tabId: state.tabId,
        reason: { kind: "error", failure: event.failure },
      };

    case "cleanup_completed": {
      if ((state.phase !== "stopping" && state.phase !== "failed") || state.sessionId !== event.sessionId) return state;
      const reason: TerminalReason =
        state.phase === "failed"
          ? state.reason
          : event.cleanupFailure !== null && state.reason.kind !== "error"
            ? { kind: "error", failure: event.cleanupFailure }
            : state.reason;
      return { phase: "stopped", reason };
    }
  }
}
