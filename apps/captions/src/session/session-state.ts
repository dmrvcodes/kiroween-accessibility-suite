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
  | "cleanup_failed";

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
  | { readonly phase: "requesting"; readonly sessionId: string; readonly tabId: number }
  | { readonly phase: "connecting"; readonly sessionId: string; readonly tabId: number }
  | { readonly phase: "streaming"; readonly sessionId: string; readonly tabId: number }
  | {
      readonly phase: "stopping";
      readonly sessionId: string;
      readonly tabId: number;
      readonly reason: TerminalReason;
    };

export type SessionEvent =
  | { readonly type: "start_requested"; readonly sessionId: string; readonly tabId: number }
  | { readonly type: "stream_id_obtained"; readonly sessionId: string }
  | { readonly type: "streaming_started"; readonly sessionId: string }
  | { readonly type: "stop_requested"; readonly sessionId: string; readonly reason: TerminalReason }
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

    case "stream_id_obtained":
      if (state.phase !== "requesting" || state.sessionId !== event.sessionId) return state;
      return { phase: "connecting", sessionId: state.sessionId, tabId: state.tabId };

    case "streaming_started":
      if (state.phase !== "connecting" || state.sessionId !== event.sessionId) return state;
      return { phase: "streaming", sessionId: state.sessionId, tabId: state.tabId };

    case "stop_requested":
      // Idempotent: a second Stop in `stopping` or `stopped` keeps the first reason.
      if (
        (state.phase !== "requesting" && state.phase !== "connecting" && state.phase !== "streaming") ||
        state.sessionId !== event.sessionId
      ) {
        return state;
      }
      return { phase: "stopping", sessionId: state.sessionId, tabId: state.tabId, reason: event.reason };

    case "cleanup_completed": {
      if (state.phase !== "stopping" || state.sessionId !== event.sessionId) return state;
      const reason: TerminalReason =
        event.cleanupFailure !== null && state.reason.kind !== "error"
          ? { kind: "error", failure: event.cleanupFailure }
          : state.reason;
      return { phase: "stopped", reason };
    }
  }
}
