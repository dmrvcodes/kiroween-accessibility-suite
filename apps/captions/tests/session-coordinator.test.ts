import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAbortableSleep,
  probeHealth,
  waitForGateway,
  type GatewayWaitResult,
  type HealthResponse,
} from "../src/access/gateway-wake";
import type { OffscreenEvent, OffscreenResult, SessionSnapshot } from "../src/protocol/runtime-messages";
import {
  SessionCoordinator,
  type CoordinatorClock,
  type CoordinatorPorts,
  type OffscreenStartRequest,
  type SessionCoordinatorOptions,
} from "../src/session/session-coordinator";
import { CaptionsError } from "../src/session/session-state";
import type { TranscriptEvent } from "../src/transcript/transcript-reducer";

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

class FakePorts implements CoordinatorPorts {
  readonly published: SessionSnapshot[] = [];
  readonly starts: OffscreenStartRequest[] = [];
  readonly stops: string[] = [];
  readonly reported: unknown[] = [];
  streamId: () => Promise<string> = () => Promise.resolve("stream-id");
  startResult: () => Promise<OffscreenResult> = () => Promise.resolve({ ok: true });
  stopResult: () => Promise<void> = () => Promise.resolve();
  credential: string | null = "stream-credential-secret";
  credentialRejections = 0;
  #ids = 0;

  getCredential(): Promise<string | null> {
    return Promise.resolve(this.credential);
  }

  credentialRejected(): Promise<void> {
    this.credentialRejections += 1;
    this.credential = null;
    return Promise.resolve();
  }

  getStreamId(): Promise<string> {
    return this.streamId();
  }
  startOffscreen(request: OffscreenStartRequest): Promise<OffscreenResult> {
    this.starts.push(request);
    return this.startResult();
  }
  stopOffscreen(sessionId: string): Promise<void> {
    this.stops.push(sessionId);
    return this.stopResult();
  }
  publish(snapshot: SessionSnapshot): void {
    this.published.push(snapshot);
  }
  newSessionId(): string {
    this.#ids += 1;
    return `session-${this.#ids}`;
  }
  report(error: unknown): void {
    this.reported.push(error);
  }
}

class FakeClock implements CoordinatorClock {
  #now = 0;
  #nextId = 0;
  readonly #tasks = new Map<number, { readonly due: number; readonly callback: () => void }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    this.#nextId += 1;
    this.#tasks.set(this.#nextId, { due: this.#now + delayMs, callback });
    return this.#nextId;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === "number") this.#tasks.delete(handle);
  }

  advanceBy(delayMs: number): void {
    this.#now += delayMs;
    for (;;) {
      const next = [...this.#tasks.entries()]
        .filter(([, task]) => task.due <= this.#now)
        .sort(([leftId, left], [rightId, right]) => left.due - right.due || leftId - rightId)[0];
      if (next === undefined) return;
      const [id, task] = next;
      this.#tasks.delete(id);
      task.callback();
    }
  }
}

function setup(options: SessionCoordinatorOptions = {}): { ports: FakePorts; coordinator: SessionCoordinator } {
  const ports = new FakePorts();
  return { ports, coordinator: new SessionCoordinator(ports, "ws://127.0.0.1:1/stream", options) };
}

/** Monotonic across the file: gaps are allowed by the sequence guard, decreases are not. */
let seqCounter = 0;
const nextSeq = (): number => {
  seqCounter += 1;
  return seqCounter;
};
const transcript = (
  sessionId: string,
  type: "interim" | "final",
  revision: number,
  text: string,
  seq: number = nextSeq(),
): OffscreenEvent => {
  const event: TranscriptEvent = {
    type,
    sessionId,
    segmentId: "seg-1",
    revision,
    text,
    range: { startSeconds: 0, endSeconds: 1 },
  };
  return { target: "background", type: "offscreen.transcript", protocolVersion: 1, sessionId, seq, event };
};

describe("SessionCoordinator lifecycle (C-1, C-2)", () => {
  it("starts a session through requesting and connecting into streaming", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(42);
    expect(ports.published.map((s) => s.state.phase)).toEqual(["requesting", "connecting", "streaming"]);
    expect(ports.starts).toEqual([
      { sessionId: "session-1", streamId: "stream-id", gatewayUrl: "ws://127.0.0.1:1/stream", credential: "stream-credential-secret" },
    ]);
    expect(coordinator.getSnapshot().state).toEqual({ phase: "streaming", sessionId: "session-1", tabId: 42 });
  });

  it("shows interim then final caption text for the current session (C-4)", async () => {
    const { coordinator } = setup();
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(transcript("session-1", "interim", 0, "Hello"));
    expect(coordinator.getSnapshot().transcript.interim.map((s) => s.text)).toEqual(["Hello"]);
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 1, "Hello there."));
    const { interim, entries } = coordinator.getSnapshot().transcript;
    expect(interim).toEqual([]);
    expect(entries.map((s) => s.text)).toEqual(["Hello there."]);
  });

  it("makes repeated Stop safe: one cleanup, all callers wait for it", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(1);
    const release = deferred<void>();
    ports.stopResult = () => release.promise;

    const first = coordinator.stop("session-1");
    const second = coordinator.stop("session-1");
    expect(coordinator.getSnapshot().state.phase).toBe("stopping");
    let secondDone = false;
    void second.then(() => {
      secondDone = true;
    });
    await flush();
    expect(secondDone).toBe(false); // the repeat waits for the real cleanup

    release.resolve();
    await Promise.all([first, second]);
    await coordinator.stop("session-1");
    expect(ports.stops).toEqual(["session-1"]);
    expect(coordinator.getSnapshot().state).toEqual({ phase: "stopped", reason: { kind: "user_stop" } });
  });

  it("does not open the offscreen document when Stop arrives while the stream ID is pending", async () => {
    const { ports, coordinator } = setup();
    const streamId = deferred<string>();
    ports.streamId = () => streamId.promise;
    const starting = coordinator.start(1);
    await coordinator.stop("session-1");
    streamId.resolve("late-id");
    await starting;
    expect(ports.starts).toEqual([]);
    expect(coordinator.getSnapshot().state.phase).toBe("stopped");
  });

  it("does not report streaming when Stop arrives while the offscreen start is pending", async () => {
    const { ports, coordinator } = setup();
    const started = deferred<OffscreenResult>();
    ports.startResult = () => started.promise;
    const starting = coordinator.start(1);
    await flush();
    await coordinator.stop("session-1");
    started.resolve({ ok: true });
    await starting;
    expect(ports.published.map((s) => s.state.phase)).not.toContain("streaming");
    expect(ports.stops).toEqual(["session-1"]);
    expect(coordinator.getSnapshot().state).toEqual({ phase: "stopped", reason: { kind: "user_stop" } });
  });

  it("stops with tab_closed when the captured tab closes, and ignores other tabs", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(5);
    await coordinator.handleTabRemoved(6);
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
    await coordinator.handleTabRemoved(5);
    expect(coordinator.getSnapshot().state).toEqual({ phase: "stopped", reason: { kind: "tab_closed" } });
    expect(ports.stops).toEqual(["session-1"]);
  });

  it("publishes reconnecting and restored states without attempting an implicit retry", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(5);
    coordinator.handleConnectionInterrupted("session-1");
    expect(coordinator.getSnapshot().state).toEqual({ phase: "reconnecting", sessionId: "session-1", tabId: 5 });
    expect(ports.starts).toHaveLength(1);

    coordinator.handleConnectionRestored("session-1");
    expect(coordinator.getSnapshot().state).toEqual({ phase: "streaming", sessionId: "session-1", tabId: 5 });
    coordinator.handleConnectionInterrupted("stale-session");
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
  });

  it("stops and informs the user when the offscreen document reports an external end", async () => {
    const { coordinator } = setup();
    await coordinator.start(5);
    await coordinator.handleOffscreenEvent({
      target: "background",
      type: "offscreen.ended",
      protocolVersion: 1,
      seq: nextSeq(),
      sessionId: "session-1",
      outcome: { kind: "capture_ended" },
    });
    expect(coordinator.getSnapshot().state).toEqual({ phase: "stopped", reason: { kind: "capture_ended" } });
  });
});

describe("SessionCoordinator failures (C-1)", () => {
  it("remains stopped with a recoverable error when capture is denied, then allows a new Start", async () => {
    const { ports, coordinator } = setup();
    ports.streamId = () => Promise.reject(new CaptionsError("capture_denied", "denied"));
    await coordinator.start(1);
    expect(coordinator.getSnapshot().state).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "capture_denied", diagnostic: "denied" } },
    });
    expect(ports.stops).toEqual(["session-1"]); // cleanup still runs

    ports.streamId = () => Promise.resolve("ok");
    await coordinator.start(1);
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
  });

  it("releases resources and reports socket failure returned by the offscreen document", async () => {
    const { ports, coordinator } = setup();
    ports.startResult = () => Promise.resolve({ ok: false, failure: { code: "socket_failed", diagnostic: "refused" } });
    await coordinator.start(1);
    expect(ports.stops).toEqual(["session-1"]);
    expect(coordinator.getSnapshot().state).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "socket_failed", diagnostic: "refused" } },
    });
  });

  it("converts unexpected startup errors into startup_failed", async () => {
    const { ports, coordinator } = setup();
    ports.startResult = () => Promise.reject(new Error("document crashed"));
    await coordinator.start(1);
    expect(coordinator.getSnapshot().state).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "startup_failed", diagnostic: "document crashed" } },
    });
    expect(ports.reported).toHaveLength(1);
  });

  it("surfaces cleanup failure instead of hiding it", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(1);
    ports.stopResult = () => Promise.reject(new CaptionsError("cleanup_failed", "track stop threw"));
    await coordinator.stop("session-1");
    expect(coordinator.getSnapshot().state).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "cleanup_failed", diagnostic: "track stop threw" } },
    });
  });

  it("uses an injected clock to surface a hung cleanup, blocks a new Start, then settles safely", async () => {
    const clock = new FakeClock();
    const { ports, coordinator } = setup({ clock, cleanupTimeoutMs: 500 });
    await coordinator.start(1);
    const release = deferred<void>();
    ports.stopResult = () => release.promise;

    const stopping = coordinator.stop("session-1");
    clock.advanceBy(499);
    expect(coordinator.getSnapshot().state.phase).toBe("stopping");
    clock.advanceBy(1);
    expect(coordinator.getSnapshot().state).toMatchObject({
      phase: "failed",
      reason: { kind: "error", failure: { code: "cleanup_failed" } },
    });

    await coordinator.start(2);
    expect(ports.starts).toHaveLength(1); // failed cleanup keeps the original capture exclusive

    release.resolve();
    await stopping;
    expect(coordinator.getSnapshot().state).toMatchObject({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "cleanup_failed" } },
    });

    await coordinator.start(2);
    expect(coordinator.getSnapshot().state).toMatchObject({ phase: "streaming", sessionId: "session-2" });
  });
});

describe("SessionCoordinator stale-session guards (C-2, C-4)", () => {
  async function secondSessionAfterFirstStopped(): Promise<{ ports: FakePorts; coordinator: SessionCoordinator }> {
    const ctx = setup();
    await ctx.coordinator.start(1);
    await ctx.coordinator.stop("session-1");
    await ctx.coordinator.start(2);
    expect(ctx.coordinator.getSnapshot().state).toEqual({ phase: "streaming", sessionId: "session-2", tabId: 2 });
    return ctx;
  }

  it("ignores transcript events from an older session", async () => {
    const { coordinator } = await secondSessionAfterFirstStopped();
    const before = coordinator.getSnapshot();
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 0, "old text"));
    expect(coordinator.getSnapshot()).toEqual(before);
    expect(coordinator.getSnapshot().transcript.sessionId).toBe("session-2");
  });

  it("does not let an older session's end event or Stop terminate the newer session", async () => {
    const { ports, coordinator } = await secondSessionAfterFirstStopped();
    await coordinator.handleOffscreenEvent({
      target: "background",
      type: "offscreen.ended",
      protocolVersion: 1,
      seq: nextSeq(),
      sessionId: "session-1",
      outcome: { kind: "error", failure: { code: "socket_failed", diagnostic: "late" } },
    });
    await coordinator.stop("session-1");
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
    expect(ports.stops).toEqual(["session-1"]);
  });

  it("ignores a late startup reply from an older session", async () => {
    const { ports, coordinator } = setup();
    const firstStart = deferred<OffscreenResult>();
    ports.startResult = () => firstStart.promise;
    const starting = coordinator.start(1);
    await flush();
    await coordinator.stop("session-1");

    ports.startResult = () => Promise.resolve({ ok: true });
    await coordinator.start(2);
    firstStart.resolve({ ok: false, failure: { code: "socket_failed", diagnostic: "late" } });
    await starting;
    expect(coordinator.getSnapshot().state).toEqual({ phase: "streaming", sessionId: "session-2", tabId: 2 });
  });

  it("releases an orphaned offscreen session reported while the coordinator is stopped", async () => {
    const { ports, coordinator } = setup();
    await coordinator.handleOffscreenEvent({
      target: "background",
      type: "offscreen.heartbeat",
      protocolVersion: 1,
      sessionId: "orphan",
      seq: 0,
    });
    await flush();
    expect(ports.stops).toEqual(["orphan"]);
    expect(coordinator.getSnapshot().state).toEqual({ phase: "stopped", reason: null });
  });
});

describe("SessionCoordinator offscreen sequence guard (protocol v1)", () => {
  it("drops duplicate and out-of-order offscreen events without changing state", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(transcript("session-1", "interim", 0, "Hello", 5));
    const accepted = coordinator.getSnapshot();
    const publishedCount = ports.published.length;

    await coordinator.handleOffscreenEvent(transcript("session-1", "interim", 1, "Hello again", 5)); // duplicate
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 2, "Hello.", 3)); // out of order
    await coordinator.handleOffscreenEvent({
      target: "background",
      type: "offscreen.ended",
      protocolVersion: 1,
      sessionId: "session-1",
      seq: 4,
      outcome: { kind: "capture_ended" },
    });
    expect(coordinator.getSnapshot().state).toBe(accepted.state);
    expect(coordinator.getSnapshot().transcript).toBe(accepted.transcript);
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
    expect(ports.published).toHaveLength(publishedCount);
    expect(ports.reported).toHaveLength(3);

    // A gap is accepted; the session continues normally.
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 2, "Hello.", 9));
    expect(coordinator.getSnapshot().transcript.entries.map((s) => s.text)).toEqual(["Hello."]);
  });

  it("starts a fresh sequence for each session", async () => {
    const { coordinator } = setup();
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(transcript("session-1", "interim", 0, "one", 7));
    await coordinator.stop("session-1");
    await coordinator.start(2);
    await coordinator.handleOffscreenEvent(transcript("session-2", "interim", 0, "two", 0));
    expect(coordinator.getSnapshot().transcript.interim.map((s) => s.text)).toEqual(["two"]);
  });
});

describe("SessionCoordinator stream credential (C-3, C-12)", () => {
  it("fails with credential_required before tab capture when no credential is stored", async () => {
    const { ports, coordinator } = setup();
    ports.credential = null;
    let streamIdRequests = 0;
    ports.streamId = () => {
      streamIdRequests += 1;
      return Promise.resolve("stream-id");
    };
    await coordinator.start(7);
    expect(streamIdRequests).toBe(0);
    expect(ports.starts).toEqual([]);
    expect(coordinator.getSnapshot().state).toMatchObject({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "credential_required" } },
    });
  });

  it("discards the credential when the gateway rejects it as unauthorized", async () => {
    const { ports, coordinator } = setup();
    ports.startResult = () =>
      Promise.resolve({ ok: false, failure: { code: "unauthorized", diagnostic: "Gateway ended the stream: unauthorized" } });
    await coordinator.start(7);
    await flush();
    expect(ports.credentialRejections).toBe(1);
    expect(coordinator.getSnapshot().state).toMatchObject({ phase: "stopped", reason: { failure: { code: "unauthorized" } } });
  });

  it("keeps the credential for quota and concurrency failures", async () => {
    for (const code of ["quota_exhausted", "concurrency_limit"] as const) {
      const { ports, coordinator } = setup();
      ports.startResult = () => Promise.resolve({ ok: false, failure: { code, diagnostic: code } });
      await coordinator.start(7);
      await flush();
      expect(ports.credentialRejections).toBe(0);
    }
  });

  it("never puts the credential in a snapshot or a diagnostic", async () => {
    const { ports, coordinator } = setup();
    ports.streamId = () => Promise.reject(new CaptionsError("capture_denied", "Chrome refused tab capture for this tab."));
    await coordinator.start(7);
    await coordinator.start(8);
    await coordinator.stop("session-2");
    const published = JSON.stringify([...ports.published, coordinator.getSnapshot()]);
    expect(published).not.toContain("stream-credential-secret");
    expect(ports.reported.map(String).join("\n")).not.toContain("stream-credential-secret");
  });
});

describe("SessionCoordinator transcript reduction (C-4, C-5, C-7)", () => {
  const audioGap = (sessionId: string, startSeconds: number, endSeconds: number): OffscreenEvent => ({
    target: "background",
    type: "offscreen.audio-gap",
    protocolVersion: 1,
    sessionId,
    seq: nextSeq(),
    gap: { reason: "buffer_overflow", startSeconds, endSeconds, firstSeq: 0, lastSeq: 3 },
  });

  it("turns dropped audio into a visible gap entry ordered before later captions", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 0, "After the gap."));
    await coordinator.handleOffscreenEvent(audioGap("session-1", 0, 0.5));
    expect(coordinator.getSnapshot().transcript.entries).toEqual([
      expect.objectContaining({ kind: "gap", text: "Audio unavailable from 0:00 to 0:01", reasons: ["buffer_overflow"] }),
      expect.objectContaining({ kind: "caption", text: "After the gap." }),
    ]);
    const published = ports.published.length;
    await coordinator.handleOffscreenEvent(audioGap("session-1", 0.1, 0.4)); // already covered
    expect(ports.published).toHaveLength(published);
  });

  it("reports a conflicting final by segment ID and count without its text and keeps the accepted text", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(1);
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 0, "Accepted text."));
    const published = ports.published.length;
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 0, "Secret rewrite."));
    expect(coordinator.getSnapshot().transcript.entries.map((entry) => entry.text)).toEqual(["Accepted text."]);
    expect(ports.published).toHaveLength(published);
    expect(coordinator.getTranscript()?.conflicts).toBe(1);
    const reports = ports.reported.map(String).join("\n");
    expect(reports).toContain("seg-1");
    expect(reports).toContain("1 so far");
    expect(reports).not.toContain("Secret rewrite");
    expect(reports).not.toContain("Accepted text");
  });
});

describe("SessionCoordinator reconnect events (C-5, Task 10)", () => {
  const envelope = (sessionId: string) => ({ target: "background", protocolVersion: 1, sessionId, seq: nextSeq() }) as const;
  const lost = (sessionId: string): OffscreenEvent => ({ ...envelope(sessionId), type: "offscreen.connection-lost", attempt: 0 });
  const restored = (sessionId: string): OffscreenEvent => ({ ...envelope(sessionId), type: "offscreen.connection-restored" });
  const lostGap = (sessionId: string): OffscreenEvent => ({
    ...envelope(sessionId),
    type: "offscreen.audio-gap",
    gap: { reason: "connection_lost", startSeconds: 1, endSeconds: 3 },
  });
  const interim = (sessionId: string, segmentId: string): OffscreenEvent => ({
    ...envelope(sessionId),
    type: "offscreen.transcript",
    event: { type: "interim", sessionId, segmentId, revision: 0, text: "maybe", range: { startSeconds: 1, endSeconds: 2 } },
  });

  it("enters reconnecting, drops provisional text of the lost stream and returns to streaming", async () => {
    const { coordinator } = setup();
    await coordinator.start(3);
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 0, "Kept."));
    await coordinator.handleOffscreenEvent(interim("session-1", "seg-2"));
    await coordinator.handleOffscreenEvent(lost("session-1"));
    expect(coordinator.getSnapshot().state.phase).toBe("reconnecting");
    expect(coordinator.getSnapshot().transcript.interim).toEqual([]);
    await coordinator.handleOffscreenEvent(interim("session-1", "seg-3")); // in-flight results are not shown
    expect(coordinator.getSnapshot().transcript.interim).toEqual([]);

    await coordinator.handleOffscreenEvent(restored("session-1"));
    await coordinator.handleOffscreenEvent(lostGap("session-1"));
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
    expect(coordinator.getSnapshot().transcript.entries).toEqual([
      expect.objectContaining({ kind: "caption", text: "Kept." }),
      expect.objectContaining({ kind: "gap", reasons: ["connection_lost"], text: "Audio unavailable from 0:01 to 0:03" }),
    ]);
  });

  it("after exhaustion stops with reconnect_exhausted, keeps the transcript and never restarts", async () => {
    const { ports, coordinator } = setup();
    await coordinator.start(3);
    await coordinator.handleOffscreenEvent(transcript("session-1", "final", 0, "Kept."));
    await coordinator.handleOffscreenEvent(lost("session-1"));
    await coordinator.handleOffscreenEvent(lostGap("session-1"));
    await coordinator.handleOffscreenEvent({
      ...envelope("session-1"),
      type: "offscreen.ended",
      outcome: { kind: "error", failure: { code: "reconnect_exhausted", diagnostic: "Gave up." } },
    });
    expect(coordinator.getSnapshot().state).toEqual({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "reconnect_exhausted", diagnostic: "Gave up." } },
    });
    expect(coordinator.getSnapshot().transcript.entries.map((entry) => entry.kind)).toEqual(["caption", "gap"]);
    expect(coordinator.getTranscript()?.finals.map((segment) => segment.text)).toEqual(["Kept."]);
    expect(ports.stops).toEqual(["session-1"]);
    expect(ports.starts).toHaveLength(1);
    expect(ports.credentialRejections).toBe(0);
  });

  it("ignores reconnect events of a stale session", async () => {
    const { coordinator } = setup();
    await coordinator.start(3);
    await coordinator.handleOffscreenEvent(lost("other-session"));
    expect(coordinator.getSnapshot().state.phase).toBe("streaming");
  });
});

describe("SessionCoordinator gateway wake (Task 15.c, C-3)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Records the order of the Start steps; `wait` is the gateway wake port. */
  class WakingPorts extends FakePorts {
    readonly order: string[] = [];
    wait: (onWaking: () => void, signal: AbortSignal) => Promise<GatewayWaitResult> = () => Promise.resolve({ ok: true });

    override getCredential(): Promise<string | null> {
      this.order.push("credential");
      return super.getCredential();
    }
    override getStreamId(): Promise<string> {
      this.order.push("streamId");
      return super.getStreamId();
    }
    override startOffscreen(request: OffscreenStartRequest): Promise<OffscreenResult> {
      this.order.push("offscreen");
      return super.startOffscreen(request);
    }
    ensureGateway(onWaking: () => void, signal: AbortSignal): Promise<GatewayWaitResult> {
      this.order.push("gateway");
      return this.wait(onWaking, signal);
    }
  }

  const wakingSetup = (): { ports: WakingPorts; coordinator: SessionCoordinator } => {
    const ports = new WakingPorts();
    return { ports, coordinator: new SessionCoordinator(ports, "ws://127.0.0.1:1/stream") };
  };

  it("waits after reading the credential and before requesting the stream ID; a warm start is unchanged", async () => {
    const { ports, coordinator } = wakingSetup();
    await coordinator.start(4);
    expect(ports.order).toEqual(["credential", "gateway", "streamId", "offscreen"]);
    expect(ports.published.map((s) => s.state)).toEqual([
      { phase: "requesting", sessionId: "session-1", tabId: 4 },
      { phase: "connecting", sessionId: "session-1", tabId: 4 },
      { phase: "streaming", sessionId: "session-1", tabId: 4 },
    ]);
  });

  it("publishes the waking state once while the caption service starts", async () => {
    const { ports, coordinator } = wakingSetup();
    ports.wait = (onWaking) => {
      onWaking();
      onWaking(); // a repeat does not publish again
      return Promise.resolve({ ok: true });
    };
    await coordinator.start(4);
    expect(ports.published.map((s) => s.state)).toEqual([
      { phase: "requesting", sessionId: "session-1", tabId: 4 },
      { phase: "requesting", sessionId: "session-1", tabId: 4, waking: true },
      { phase: "connecting", sessionId: "session-1", tabId: 4 },
      { phase: "streaming", sessionId: "session-1", tabId: 4 },
    ]);
  });

  it("fails with socket_failed and never requests capture when the service does not answer", async () => {
    const { ports, coordinator } = wakingSetup();
    ports.wait = () => Promise.resolve({ ok: false, reason: "unreachable" });
    await coordinator.start(4);
    expect(ports.order).toEqual(["credential", "gateway"]);
    expect(ports.starts).toEqual([]);
    expect(ports.stops).toEqual(["session-1"]);
    expect(coordinator.getSnapshot().state).toMatchObject({
      phase: "stopped",
      reason: { kind: "error", failure: { code: "socket_failed" } },
    });
    expect(ports.credentialRejections).toBe(0);
  });

  it("does not wait without a credential", async () => {
    const { ports, coordinator } = wakingSetup();
    ports.credential = null;
    await coordinator.start(4);
    expect(ports.order).toEqual(["credential"]);
  });

  for (const [moment, stopAtMs] of [
    ["a retry probe", 7_000],
    ["the pause between probes", 12_000],
  ] as const) {
    it(`Stop during ${moment} aborts the wait: no stream ID, no offscreen start, one stop, no timers left`, async () => {
      vi.useFakeTimers();
      const { ports, coordinator } = wakingSetup();
      const requests: AbortSignal[] = [];
      const sleep = createAbortableSleep({
        setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
        clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
      });
      ports.wait = (onWaking, signal) =>
        waitForGateway({
          // A sleeping gateway: every request hangs until its timeout or the abort.
          probe: (timeoutMs, probeSignal) =>
            probeHealth(
              (_url, init) => {
                requests.push(init.signal);
                return new Promise<HealthResponse>(() => undefined);
              },
              "http://127.0.0.1:1/health",
              timeoutMs,
              probeSignal,
            ),
          now: () => Date.now(),
          sleep,
          keepAlive: () => undefined,
          onWaking,
          signal,
          firstTimeoutMs: 3_000,
          attemptTimeoutMs: 8_000,
          retryDelayMs: 2_000,
          budgetMs: 90_000,
        });

      const starting = coordinator.start(4);
      await flush();
      expect(requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(3_000);
      await flush();
      expect(coordinator.getSnapshot().state).toEqual({ phase: "requesting", sessionId: "session-1", tabId: 4, waking: true });
      await vi.advanceTimersByTimeAsync(stopAtMs - 3_000);
      await flush();
      expect(requests).toHaveLength(2);
      await coordinator.stop("session-1");
      await starting;

      expect(ports.order).toEqual(["credential", "gateway"]);
      expect(ports.starts).toEqual([]);
      expect(ports.stops).toEqual(["session-1"]);
      expect(coordinator.getSnapshot().state).toEqual({ phase: "stopped", reason: { kind: "user_stop" } });
      expect(ports.published.filter((s) => s.state.phase === "stopping")).toHaveLength(1);
      expect(ports.published.filter((s) => s.state.phase === "stopped")).toHaveLength(1);
      expect(requests.every((signal) => signal.aborted)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      const sent = requests.length;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(requests).toHaveLength(sent);
      expect(ports.order).toEqual(["credential", "gateway"]);
      expect(ports.reported).toEqual([]);
    });
  }
});
