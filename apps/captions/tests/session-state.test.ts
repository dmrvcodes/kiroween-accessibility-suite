import { describe, expect, it } from "vitest";
import { INITIAL_SESSION_STATE, reduceSession, type SessionState } from "../src/session/session-state";

const userStop = { kind: "user_stop" } as const;

function streaming(sessionId = "a", tabId = 7): SessionState {
  let state = reduceSession(INITIAL_SESSION_STATE, { type: "start_requested", sessionId, tabId });
  state = reduceSession(state, { type: "stream_id_obtained", sessionId });
  return reduceSession(state, { type: "streaming_started", sessionId });
}

describe("reduceSession (C-1, C-2)", () => {
  it("walks stopped -> requesting -> connecting -> streaming -> stopping -> stopped", () => {
    const phases: string[] = [];
    let state = INITIAL_SESSION_STATE;
    const step = (event: Parameters<typeof reduceSession>[1]): void => {
      state = reduceSession(state, event);
      phases.push(state.phase);
    };
    step({ type: "start_requested", sessionId: "a", tabId: 7 });
    step({ type: "stream_id_obtained", sessionId: "a" });
    step({ type: "streaming_started", sessionId: "a" });
    step({ type: "stop_requested", sessionId: "a", reason: userStop });
    step({ type: "cleanup_completed", sessionId: "a", cleanupFailure: null });
    expect(phases).toEqual(["requesting", "connecting", "streaming", "stopping", "stopped"]);
    expect(state).toEqual({ phase: "stopped", reason: userStop });
  });

  it("marks a requesting session as waking for the caption service, once and only for that session (Task 15.c)", () => {
    const requesting = reduceSession(INITIAL_SESSION_STATE, { type: "start_requested", sessionId: "a", tabId: 7 });
    const waking = reduceSession(requesting, { type: "gateway_waking", sessionId: "a" });
    expect(waking).toEqual({ phase: "requesting", sessionId: "a", tabId: 7, waking: true });
    expect(reduceSession(waking, { type: "gateway_waking", sessionId: "a" })).toBe(waking);
    expect(reduceSession(requesting, { type: "gateway_waking", sessionId: "b" })).toBe(requesting);
    const active = streaming();
    expect(reduceSession(active, { type: "gateway_waking", sessionId: "a" })).toBe(active);
    // The flag ends with the wait: the stream ID moves on to connecting, Stop to stopping.
    expect(reduceSession(waking, { type: "stream_id_obtained", sessionId: "a" })).toEqual({ phase: "connecting", sessionId: "a", tabId: 7 });
    expect(reduceSession(waking, { type: "stop_requested", sessionId: "a", reason: userStop })).toEqual({
      phase: "stopping",
      sessionId: "a",
      tabId: 7,
      reason: userStop,
    });
  });

  it("ignores Start while a session is active (no implicit restart)", () => {
    const state = streaming();
    expect(reduceSession(state, { type: "start_requested", sessionId: "b", tabId: 9 })).toBe(state);
  });

  it("can stop from requesting and connecting, not only streaming", () => {
    const requesting = reduceSession(INITIAL_SESSION_STATE, { type: "start_requested", sessionId: "a", tabId: 1 });
    expect(reduceSession(requesting, { type: "stop_requested", sessionId: "a", reason: userStop }).phase).toBe("stopping");
    const connecting = reduceSession(requesting, { type: "stream_id_obtained", sessionId: "a" });
    expect(reduceSession(connecting, { type: "stop_requested", sessionId: "a", reason: userStop }).phase).toBe("stopping");
  });

  it("models reconnecting explicitly without implicitly restarting capture", () => {
    const active = streaming();
    const reconnecting = reduceSession(active, { type: "connection_lost", sessionId: "a" });
    expect(reconnecting).toEqual({ phase: "reconnecting", sessionId: "a", tabId: 7 });
    expect(reduceSession(reconnecting, { type: "reconnected", sessionId: "a" })).toEqual(active);
    expect(reduceSession(reconnecting, { type: "start_requested", sessionId: "b", tabId: 8 })).toBe(reconnecting);
    expect(reduceSession(reconnecting, { type: "stop_requested", sessionId: "a", reason: userStop }).phase).toBe("stopping");
  });

  it("exposes failed until cleanup has actually settled", () => {
    const failure = { code: "socket_failed", diagnostic: "connection closed" } as const;
    const failed = reduceSession(streaming(), { type: "failure_detected", sessionId: "a", failure });
    expect(failed).toEqual({
      phase: "failed",
      sessionId: "a",
      tabId: 7,
      reason: { kind: "error", failure },
    });
    expect(reduceSession(failed, { type: "start_requested", sessionId: "b", tabId: 8 })).toBe(failed);
    expect(reduceSession(failed, { type: "cleanup_completed", sessionId: "a", cleanupFailure: null })).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure },
    });
  });

  it("makes Stop idempotent and keeps the first terminal reason", () => {
    const stopping = reduceSession(streaming(), { type: "stop_requested", sessionId: "a", reason: { kind: "tab_closed" } });
    expect(reduceSession(stopping, { type: "stop_requested", sessionId: "a", reason: userStop })).toBe(stopping);
    const stopped = reduceSession(stopping, { type: "cleanup_completed", sessionId: "a", cleanupFailure: null });
    expect(stopped).toEqual({ phase: "stopped", reason: { kind: "tab_closed" } });
    expect(reduceSession(stopped, { type: "stop_requested", sessionId: "a", reason: userStop })).toBe(stopped);
  });

  it("ignores every event carrying a stale session ID", () => {
    const state = streaming("b");
    const stale = [
      { type: "stream_id_obtained", sessionId: "a" },
      { type: "streaming_started", sessionId: "a" },
      { type: "stop_requested", sessionId: "a", reason: userStop },
      { type: "cleanup_completed", sessionId: "a", cleanupFailure: null },
    ] as const;
    for (const event of stale) expect(reduceSession(state, event)).toBe(state);
  });

  it("reports a cleanup failure as the terminal error unless an error was already recorded", () => {
    const failure = { code: "cleanup_failed", diagnostic: "x" } as const;
    const stopping = reduceSession(streaming(), { type: "stop_requested", sessionId: "a", reason: userStop });
    expect(reduceSession(stopping, { type: "cleanup_completed", sessionId: "a", cleanupFailure: failure })).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure },
    });

    const socket = { kind: "error", failure: { code: "socket_failed", diagnostic: "y" } } as const;
    const failing = reduceSession(streaming(), { type: "stop_requested", sessionId: "a", reason: socket });
    expect(reduceSession(failing, { type: "cleanup_completed", sessionId: "a", cleanupFailure: failure })).toEqual({
      phase: "stopped",
      reason: socket,
    });
  });

  it("changes a hanging cleanup to failed, then only becomes stopped once cleanup settles", () => {
    const stopping = reduceSession(streaming(), { type: "stop_requested", sessionId: "a", reason: userStop });
    const failure = { code: "cleanup_failed", diagnostic: "timeout" } as const;
    const failed = reduceSession(stopping, { type: "cleanup_timed_out", sessionId: "a", failure });
    expect(failed).toMatchObject({ phase: "failed", reason: { kind: "error", failure } });
    expect(reduceSession(failed, { type: "cleanup_completed", sessionId: "a", cleanupFailure: null })).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure },
    });
  });
});
