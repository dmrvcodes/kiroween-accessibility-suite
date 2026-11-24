import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Pcm16AudioFrame } from "../src/audio/audio-frame";
import { GatewayConnectionError, type GatewayConnection } from "../src/offscreen/gateway-connection";
import {
  OffscreenController,
  type GatewayOpenOptions,
  type ReconnectClock,
} from "../src/offscreen/offscreen-controller";
import type { ConnectionLoss, ReconnectPolicy } from "../src/offscreen/reconnect-policy";
import type { TabAudio, TabAudioHandlers } from "../src/offscreen/tab-audio";
import { offscreenEventSchema, type OffscreenEvent } from "../src/protocol/runtime-messages";
import { newTranscript, reduceAll, type TranscriptEvent } from "../src/transcript/transcript-reducer";

class FakeClock implements ReconnectClock {
  #now = 0;
  #nextId = 0;
  readonly #tasks = new Map<number, { readonly due: number; readonly callback: () => void }>();

  now(): number {
    return this.#now;
  }
  setTimeout(callback: () => void, delayMs: number): unknown {
    this.#nextId += 1;
    this.#tasks.set(this.#nextId, { due: this.#now + delayMs, callback });
    return this.#nextId;
  }
  clearTimeout(handle: unknown): void {
    if (typeof handle === "number") this.#tasks.delete(handle);
  }
  get pending(): number {
    return this.#tasks.size;
  }
  advanceBy(delayMs: number): void {
    const target = this.#now + delayMs;
    for (;;) {
      const next = [...this.#tasks.entries()]
        .filter(([, task]) => task.due <= target)
        .sort(([leftId, left], [rightId, right]) => left.due - right.due || leftId - rightId)[0];
      if (next === undefined) break;
      const [id, task] = next;
      this.#tasks.delete(id);
      this.#now = task.due;
      task.callback();
    }
    this.#now = target;
  }
}

class FakeAudio implements TabAudio {
  readonly format = { encoding: "pcm_s16le", sampleRateHz: 16_000, channels: 1 } as const;
  closeCalls = 0;
  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }
}

class FakeGateway implements GatewayConnection {
  readonly sent: number[] = [];
  closeCalls = 0;
  sendAudio(frame: Pcm16AudioFrame): void {
    this.sent.push(frame.seq);
  }
  close(): void {
    this.closeCalls += 1;
  }
}

type Behavior = "connect" | "hang" | { readonly reject: GatewayConnectionError };

interface Opened {
  readonly options: GatewayOpenOptions;
  readonly gateway: FakeGateway;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

const POLICY: ReconnectPolicy = { maxAttempts: 4, baseDelayMs: 500, maxDelayMs: 4_000, deadlineMs: 20_000 };

function harness(behaviors: Behavior[] = [], policy: ReconnectPolicy = POLICY) {
  const clock = new FakeClock();
  const audio = new FakeAudio();
  const emitted: OffscreenEvent[] = [];
  const opened: Opened[] = [];
  let handlers: TabAudioHandlers | null = null;
  const controller = new OffscreenController({
    openTabAudio: (_streamId, audioHandlers) => {
      handlers = audioHandlers;
      return Promise.resolve(audio);
    },
    openGateway: (options) => {
      const gateway = new FakeGateway();
      opened.push({ options, gateway });
      // The first call is the initial stream; later calls follow the scripted behaviors.
      const behavior: Behavior = opened.length === 1 ? "connect" : (behaviors.shift() ?? "connect");
      if (behavior === "connect") return Promise.resolve(gateway);
      if (behavior === "hang") {
        return new Promise<GatewayConnection>((_resolve, reject) => {
          options.signal.addEventListener("abort", () =>
            reject(new GatewayConnectionError("startup_failed", "aborted", { kind: "aborted" })),
          );
        });
      }
      return Promise.reject(behavior.reject);
    },
    emit: (event) => emitted.push(event),
    report: () => undefined,
    heartbeatMs: 60_000_000,
    audioQueueLimits: { maxBytes: 1024 * 1024, maxDurationMs: 100 }, // replay window: 10 frames
    reconnectPolicy: policy,
    clock,
    random: () => 0, // delays 250, 500, 1000, 2000 ms
  });
  const frame = (seq: number): void => {
    if (handlers === null) throw new Error("audio not opened");
    handlers.onFrame({
      type: "pcm16.frame",
      seq,
      startSample: seq * 160,
      sampleCount: 160,
      sampleRateHz: 16_000,
      pcm: new ArrayBuffer(320),
    });
  };
  const frames = (from: number, to: number): void => {
    for (let seq = from; seq <= to; seq += 1) frame(seq);
  };
  const stream = (index: number): Opened => {
    const value = opened[index];
    if (value === undefined) throw new Error(`stream ${index} not opened`);
    return value;
  };
  const types = (): string[] => emitted.map((event) => event.type);
  const ofType = <T extends OffscreenEvent["type"]>(type: T) =>
    emitted.filter((event): event is Extract<OffscreenEvent, { type: T }> => event.type === type);
  return { clock, audio, emitted, opened, controller, frame, frames, stream, types, ofType };
}

const command = { sessionId: "s1", streamId: "id", gatewayUrl: "ws://127.0.0.1:1/stream", credential: "cred" } as const;

const loss = (value: ConnectionLoss, code: "socket_failed" | "unauthorized" = "socket_failed") =>
  new GatewayConnectionError(code, `lost: ${value.kind}`, value);

const result = (
  type: "interim" | "final",
  segmentId: string,
  startSeconds: number,
  endSeconds: number,
  text = segmentId,
): TranscriptEvent => ({ type, sessionId: "s1", segmentId, revision: type === "final" ? 1 : 0, text, range: { startSeconds, endSeconds } });

describe("OffscreenController reconnect (C-5)", () => {
  it("reconnects after a retryable loss, replays in-window audio and reports the lost range once", async () => {
    const h = harness();
    expect(await h.controller.start(command)).toEqual({ ok: true });
    h.frames(0, 4); // 0-50 ms, delivered on stream 0
    const first = h.stream(0);
    first.options.onTranscript(result("final", "seg-1", 0, 0.02)); // confirms frames 0-1
    first.options.onTranscript(result("interim", "seg-2", 0.02, 0.05));
    first.options.onClosed(loss({ kind: "socket_closed" }));

    expect(h.ofType("offscreen.connection-lost")).toHaveLength(1);
    expect(h.audio.closeCalls).toBe(0); // capture and playback stay alive
    h.frames(5, 14); // outage audio; the 10-frame window pushes out unconfirmed frames 2-4
    expect(first.gateway.sent).toEqual([0, 1, 2, 3, 4]); // nothing is sent while reconnecting

    h.clock.advanceBy(250);
    await flush();
    expect(h.opened).toHaveLength(2);
    const second = h.stream(1);
    expect(second.options.sessionId).toBe("s1");
    expect(second.options.credential).toBe("cred");
    expect(second.gateway.sent).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14]); // replay in capture order
    const gaps = h.ofType("offscreen.audio-gap");
    expect(gaps.map((event) => event.gap)).toEqual([
      { reason: "connection_lost", startSeconds: 0.02, endSeconds: 0.05, firstSeq: 2, lastSeq: 4 },
    ]);
    expect(h.types().slice(-2)).toEqual(["offscreen.connection-restored", "offscreen.audio-gap"]);

    second.options.onTranscript(result("final", "seg-1", 0.05, 0.1, "after"));
    const finals = h.ofType("offscreen.transcript").map((event) => event.event.segmentId);
    expect(finals).toEqual(["seg-1", "seg-2", "c1:seg-1"]); // namespaced: no collision with stream 0

    // Stale callbacks of the lost stream are ignored.
    const before = h.emitted.length;
    first.options.onTranscript(result("final", "seg-3", 0.03, 0.05));
    first.options.onClosed(loss({ kind: "socket_closed" }));
    expect(h.emitted).toHaveLength(before);
    expect(h.clock.pending).toBe(0);
    for (const event of h.emitted) expect(offscreenEventSchema.safeParse(event).success).toBe(true);

    await h.controller.stop("s1");
    expect(h.audio.closeCalls).toBe(1);
    expect(second.gateway.closeCalls).toBe(1);
  });

  it("reports provisional speech whose audio already left the replay window as a gap", async () => {
    const h = harness();
    await h.controller.start(command);
    h.frames(0, 19); // 0-200 ms delivered; only the last 100 ms stay replayable
    h.stream(0).options.onTranscript(result("interim", "seg-1", 0.05, 0.2));
    h.stream(0).options.onClosed(loss({ kind: "ready_timeout" }));
    h.clock.advanceBy(250);
    await flush();
    expect(h.ofType("offscreen.audio-gap").map((event) => event.gap)).toEqual([
      { reason: "connection_lost", startSeconds: 0.05, endSeconds: 0.1 },
    ]);
    expect(h.stream(1).gateway.sent).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    await h.controller.stop("s1");
  });

  it("Stop during reconnecting cancels the backoff timer, the deadline and the pending attempt", async () => {
    const h = harness(["hang"]);
    await h.controller.start(command);
    h.stream(0).options.onClosed(loss({ kind: "socket_error" }));
    expect(h.clock.pending).toBe(2); // backoff + deadline
    h.clock.advanceBy(250);
    await flush();
    const attempt = h.stream(1);
    expect(attempt.options.signal.aborted).toBe(false);

    await h.controller.stop("s1");
    await h.controller.stop("s1");
    expect(attempt.options.signal.aborted).toBe(true);
    expect(h.clock.pending).toBe(0);
    expect(h.audio.closeCalls).toBe(1);
    h.clock.advanceBy(60_000);
    await flush();
    expect(h.opened).toHaveLength(2); // no further attempts
    expect(h.types()).not.toContain("offscreen.ended");
  });

  it("Stop while waiting for the first backoff leaves no scheduled work", async () => {
    const h = harness();
    await h.controller.start(command);
    h.stream(0).options.onClosed(loss({ kind: "socket_closed" }));
    await h.controller.stop("s1");
    expect(h.clock.pending).toBe(0);
    h.clock.advanceBy(60_000);
    await flush();
    expect(h.opened).toHaveLength(1);
  });

  it("gives up after maxAttempts, reports queued audio as lost and releases everything", async () => {
    const failing = { reject: loss({ kind: "socket_error" }) };
    const h = harness([failing, failing, failing, failing]);
    await h.controller.start(command);
    h.frames(0, 2);
    h.stream(0).options.onTranscript(result("final", "seg-1", 0, 0.03, "kept"));
    h.stream(0).options.onClosed(loss({ kind: "socket_closed" }));
    h.frames(3, 5);
    for (const delay of [250, 500, 1000, 2000]) {
      h.clock.advanceBy(delay);
      await flush();
    }
    expect(h.opened).toHaveLength(5);
    expect(h.types().slice(-2)).toEqual(["offscreen.audio-gap", "offscreen.ended"]);
    expect(h.ofType("offscreen.audio-gap").at(-1)?.gap).toEqual({
      reason: "connection_lost",
      startSeconds: 0.03,
      endSeconds: 0.06,
    });
    expect(h.ofType("offscreen.ended")[0]?.outcome).toEqual({
      kind: "error",
      failure: { code: "reconnect_exhausted", diagnostic: "Gave up reconnecting after 4 attempt(s) (attempts)." },
    });
    expect(h.clock.pending).toBe(0);
    expect(h.audio.closeCalls).toBe(1);
    expect(h.controller.activeSessionId).toBeNull();
    h.clock.advanceBy(60_000);
    await flush();
    expect(h.opened).toHaveLength(5); // never restarts on its own (C-1)
  });

  it("gives up at the deadline and aborts an attempt that is still pending", async () => {
    const h = harness(["hang"], { ...POLICY, deadlineMs: 1_000 });
    await h.controller.start(command);
    h.stream(0).options.onClosed(loss({ kind: "socket_closed" }));
    h.clock.advanceBy(250);
    await flush();
    const attempt = h.stream(1);
    h.clock.advanceBy(750);
    await flush();
    expect(attempt.options.signal.aborted).toBe(true);
    expect(h.ofType("offscreen.ended")[0]?.outcome).toMatchObject({
      kind: "error",
      failure: { code: "reconnect_exhausted", diagnostic: "Gave up reconnecting after 1 attempt(s) (deadline)." },
    });
    expect(h.clock.pending).toBe(0);
    expect(h.opened).toHaveLength(2);
  });

  it("does not retry a non-retryable loss", async () => {
    const h = harness();
    await h.controller.start(command);
    h.stream(0).options.onClosed(loss({ kind: "gateway_end", code: "quota_exhausted" }));
    await flush();
    expect(h.types()).toEqual(["offscreen.ended"]);
    expect(h.clock.pending).toBe(0);
    expect(h.opened).toHaveLength(1);
  });

  it("stops with unauthorized when the credential is refused during reconnect", async () => {
    const h = harness([{ reject: loss({ kind: "gateway_end", code: "unauthorized" }, "unauthorized") }]);
    await h.controller.start(command);
    h.stream(0).options.onClosed(loss({ kind: "gateway_end", code: "server_shutdown" }));
    h.clock.advanceBy(250);
    await flush();
    expect(h.ofType("offscreen.ended")[0]?.outcome).toEqual({
      kind: "error",
      failure: { code: "unauthorized", diagnostic: "lost: gateway_end" },
    });
    expect(h.clock.pending).toBe(0);
    expect(h.audio.closeCalls).toBe(1);
  });

  it("property: finals stay unique and never conflict across any interleaving of streams and losses", async () => {
    type Op = { readonly kind: "final"; readonly stream: number; readonly seg: number } | { readonly kind: "lose" };
    const op = fc.oneof(
      fc.record({ kind: fc.constant("final" as const), stream: fc.nat({ max: 3 }), seg: fc.integer({ min: 1, max: 3 }) }),
      fc.constant({ kind: "lose" as const }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(op, { maxLength: 25 }), async (ops) => {
        const h = harness();
        await h.controller.start(command);
        let time = 0;
        for (const step of ops) {
          const current = h.opened.length - 1;
          if (step.kind === "lose") {
            h.stream(current).options.onClosed(loss({ kind: "socket_closed" }));
            h.clock.advanceBy(250);
            await flush();
            continue;
          }
          // Any stream opened so far may deliver, including stale ones; gateways restart at seg-1.
          const index = Math.min(step.stream, current);
          const target = h.opened[index];
          if (target === undefined) continue;
          time += 0.01;
          // Text differs per stream, so a cross-stream ID collision would show up as a conflict.
          target.options.onTranscript(result("final", `seg-${step.seg}`, time, time + 0.01, `text-${index}-${step.seg}`));
        }
        const events = h.ofType("offscreen.transcript").map((event) => event.event);
        const ids = events.map((event) => event.segmentId);
        const reduced = reduceAll(newTranscript("s1"), events);
        await h.controller.stop("s1");
        return new Set(ids).size === reduced.finals.length && reduced.conflicts === 0 && h.clock.pending === 0;
      }),
      { numRuns: 100 },
    );
  });
});
