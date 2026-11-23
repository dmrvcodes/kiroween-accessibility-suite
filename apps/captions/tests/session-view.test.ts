import { describe, expect, it } from "vitest";
import { canStart, mergeSnapshot, statusText, stoppableSessionId, terminalNotice } from "../src/captions/session-view";
import type { SessionSnapshot } from "../src/protocol/runtime-messages";
import type { CaptionFailureCode } from "../src/session/session-state";

describe("session view (C-1, C-6)", () => {
  it("gives every phase a textual status", () => {
    expect(statusText({ phase: "stopped", reason: null })).toMatch(/^Stopped/);
    expect(statusText({ phase: "requesting", sessionId: "s", tabId: 1 })).toMatch(/^Starting/);
    expect(statusText({ phase: "connecting", sessionId: "s", tabId: 1 })).toMatch(/^Starting/);
    expect(statusText({ phase: "streaming", sessionId: "s", tabId: 1 })).toMatch(/^Active/);
    expect(statusText({ phase: "reconnecting", sessionId: "s", tabId: 1 })).toMatch(/^Reconnecting/);
    expect(statusText({ phase: "stopping", sessionId: "s", tabId: 1, reason: { kind: "user_stop" } })).toMatch(/^Stopping/);
    expect(
      statusText({
        phase: "failed",
        sessionId: "s",
        tabId: 1,
        reason: { kind: "error", failure: { code: "socket_failed", diagnostic: "closed" } },
      }),
    ).toMatch(/^Captions stopped with an error/);
  });

  it("gives every failure an actionable error message", () => {
    const codes: CaptionFailureCode[] = [
      "capture_denied",
      "unsupported_tab",
      "capture_unavailable",
      "socket_failed",
      "protocol_mismatch",
      "startup_failed",
      "cleanup_failed",
    ];
    for (const code of codes) {
      const notice = terminalNotice({ kind: "error", failure: { code, diagnostic: "" } });
      expect(notice?.severity).toBe("error");
      expect(notice?.text).toMatch(/Start captions|Reload the extension/);
    }
    expect(terminalNotice({ kind: "error", failure: { code: "protocol_mismatch", diagnostic: "" } })?.text).toMatch(
      /different protocol versions.*Update the extension and the gateway/,
    );
    expect(terminalNotice({ kind: "user_stop" })).toBeNull();
    expect(terminalNotice({ kind: "tab_closed" })?.severity).toBe("info");
  });

  it("allows Start only when stopped and Stop only for a starting or streaming session", () => {
    expect(canStart({ phase: "stopped", reason: null })).toBe(true);
    expect(canStart({ phase: "streaming", sessionId: "s", tabId: 1 })).toBe(false);
    expect(stoppableSessionId({ phase: "requesting", sessionId: "s", tabId: 1 })).toBe("s");
    expect(stoppableSessionId({ phase: "reconnecting", sessionId: "s", tabId: 1 })).toBe("s");
    expect(stoppableSessionId({ phase: "stopping", sessionId: "s", tabId: 1, reason: { kind: "user_stop" } })).toBeNull();
  });

  it("keeps the last stopped view when a restarted service worker reports an empty state", () => {
    const failed: SessionSnapshot = {
      state: { phase: "stopped", reason: { kind: "error", failure: { code: "socket_failed", diagnostic: "" } } },
      transcript: { sessionId: "s", interim: [], entries: [], omittedEntryCount: 0 },
    };
    const fresh: SessionSnapshot = { state: { phase: "stopped", reason: null }, transcript: { sessionId: null, interim: [], entries: [], omittedEntryCount: 0 } };
    expect(mergeSnapshot(failed, fresh)).toBe(failed);
    const active: SessionSnapshot = { state: { phase: "requesting", sessionId: "t", tabId: 1 }, transcript: { sessionId: "t", interim: [], entries: [], omittedEntryCount: 0 } };
    expect(mergeSnapshot(failed, active)).toBe(active);
  });
});
