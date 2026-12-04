import { describe, expect, it } from "vitest";
import { canStart, mergeSnapshot, phaseBadge, statusText, stoppableSessionId, terminalNotice } from "../src/captions/session-view";
import { FAILURE_CODES } from "../src/protocol/common";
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

  it("says that the caption service is starting while Start waits for it (Task 15.c)", () => {
    expect(statusText({ phase: "requesting", sessionId: "s", tabId: 1, waking: true })).toBe(
      "Starting the caption service. This can take up to a minute.",
    );
    expect(statusText({ phase: "requesting", sessionId: "s", tabId: 1, waking: false })).toBe(
      "Starting: requesting access to this tab's audio.",
    );
    expect(statusText({ phase: "connecting", sessionId: "s", tabId: 1 })).toBe("Starting: connecting to the caption service.");
    expect(stoppableSessionId({ phase: "requesting", sessionId: "s", tabId: 1, waking: true })).toBe("s");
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
      /different protocol versions.*Update Captions to the latest version/,
    );
    expect(terminalNotice({ kind: "user_stop" })).toBeNull();
    expect(terminalNotice({ kind: "tab_closed" })?.severity).toBe("info");
    expect(terminalNotice({ kind: "error", failure: { code: "concurrency_limit", diagnostic: "" } }, true)?.text)
      .toMatch(/Another person is captioning/);
    expect(terminalNotice({ kind: "error", failure: { code: "quota_exhausted", diagnostic: "" } }, true)?.text)
      .not.toMatch(/access code/i);
  });

  it("tells a hosted user to wait and start again after a lost or unopened connection (C-3, C-5)", () => {
    const text = terminalNotice({ kind: "error", failure: { code: "socket_failed", diagnostic: "" } })?.text ?? "";
    expect(text).not.toMatch(/local/i);
    expect(text).toMatch(/lost or could not open its connection to the caption service/);
    expect(text).toMatch(/starting after a quiet period: wait a minute, then choose Start captions again\.$/);
    for (const code of FAILURE_CODES) {
      expect(terminalNotice({ kind: "error", failure: { code, diagnostic: "" } })?.text).not.toMatch(/\blocal\b/i);
    }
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

  it("names every phase in the header badge with text, and marks a failure as an error (Task 15.d)", () => {
    const error = { kind: "error", failure: { code: "socket_failed", diagnostic: "" } } as const;
    const labels = [
      phaseBadge(null),
      phaseBadge({ phase: "stopped", reason: null }),
      phaseBadge({ phase: "stopped", reason: { kind: "tab_closed" } }),
      phaseBadge({ phase: "stopped", reason: error }),
      phaseBadge({ phase: "requesting", sessionId: "s", tabId: 1 }),
      phaseBadge({ phase: "requesting", sessionId: "s", tabId: 1, waking: true }),
      phaseBadge({ phase: "connecting", sessionId: "s", tabId: 1 }),
      phaseBadge({ phase: "streaming", sessionId: "s", tabId: 1 }),
      phaseBadge({ phase: "reconnecting", sessionId: "s", tabId: 1 }),
      phaseBadge({ phase: "stopping", sessionId: "s", tabId: 1, reason: { kind: "user_stop" } }),
      phaseBadge({ phase: "failed", sessionId: "s", tabId: 1, reason: error }),
    ].map((badge) => `${badge.label}/${badge.tone}`);
    expect(labels).toEqual([
      "Connecting/progress",
      "Off/neutral",
      "Off/neutral",
      "Stopped — error/danger",
      "Starting/progress",
      "Waking service/progress",
      "Starting/progress",
      "Live/live",
      "Reconnecting/warning",
      "Stopping/progress",
      "Stopped — error/danger",
    ]);
  });
});
