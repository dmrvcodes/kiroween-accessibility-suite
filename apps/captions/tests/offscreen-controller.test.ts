import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayConnection } from "../src/offscreen/gateway-connection";
import { OffscreenController, type GatewayOpenOptions } from "../src/offscreen/offscreen-controller";
import type { TabAudio, TabAudioHandlers } from "../src/offscreen/tab-audio";
import { offscreenEventSchema, type OffscreenEvent } from "../src/protocol/runtime-messages";
import { CaptionsError } from "../src/session/session-state";
import type { Pcm16AudioFrame } from "../src/audio/audio-frame";

class FakeAudio implements TabAudio {
  readonly format = { encoding: "pcm_s16le", sampleRateHz: 16_000, channels: 1 } as const;
  closeCalls = 0;
  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }
}

class FakeGateway implements GatewayConnection {
  readonly sent: Pcm16AudioFrame[] = [];
  closeCalls = 0;
  sendAudio(frame: Pcm16AudioFrame): void {
    this.sent.push(frame);
  }
  close(): void {
    this.closeCalls += 1;
  }
}

interface Harness {
  controller: OffscreenController;
  audio: FakeAudio;
  gateway: FakeGateway;
  emitted: OffscreenEvent[];
  audioHandlers: () => TabAudioHandlers;
  gatewayOptions: () => GatewayOpenOptions;
}

function harness(openGateway?: (options: GatewayOpenOptions) => Promise<GatewayConnection>): Harness {
  const audio = new FakeAudio();
  const gateway = new FakeGateway();
  const emitted: OffscreenEvent[] = [];
  let audioHandlers: TabAudioHandlers | null = null;
  let gatewayOptions: GatewayOpenOptions | null = null;
  const controller = new OffscreenController({
    openTabAudio: (_streamId, handlers) => {
      audioHandlers = handlers;
      return Promise.resolve(audio);
    },
    openGateway: (options) => {
      gatewayOptions = options;
      return openGateway === undefined ? Promise.resolve(gateway) : openGateway(options);
    },
    emit: (event) => emitted.push(event),
    report: () => undefined,
    heartbeatMs: 1000,
    audioQueueLimits: { maxBytes: 1024, maxDurationMs: 1000 },
  });
  return {
    controller,
    audio,
    gateway,
    emitted,
    audioHandlers: () => {
      if (audioHandlers === null) throw new Error("audio not opened");
      return audioHandlers;
    },
    gatewayOptions: () => {
      if (gatewayOptions === null) throw new Error("gateway not opened");
      return gatewayOptions;
    },
  };
}

const command = { sessionId: "s1", streamId: "id", gatewayUrl: "ws://127.0.0.1:1/stream", credential: "cred" } as const;

const audioFrame = (seq: number, sampleCount = 160): Pcm16AudioFrame => ({
  type: "pcm16.frame",
  seq,
  startSample: seq * sampleCount,
  sampleCount,
  sampleRateHz: 16_000,
  pcm: new ArrayBuffer(sampleCount * 2),
});

afterEach(() => {
  vi.useRealTimers();
});

describe("OffscreenController (C-2)", () => {
  it("starts, forwards audio, and on Stop closes audio and socket exactly once", async () => {
    const h = harness();
    expect(await h.controller.start(command)).toEqual({ ok: true });
    h.audioHandlers().onFrame(audioFrame(0));
    expect(h.gateway.sent).toHaveLength(1);

    await h.controller.stop("s1");
    await h.controller.stop("s1");
    expect(h.audio.closeCalls).toBe(1);
    expect(h.gateway.closeCalls).toBe(1);
    expect(h.controller.activeSessionId).toBeNull();

    h.audioHandlers().onFrame(audioFrame(1));
    expect(h.gateway.sent).toHaveLength(1); // nothing is sent after Stop
  });

  it("releases the audio pipeline when the gateway fails during startup", async () => {
    const h = harness(() => Promise.reject(new CaptionsError("socket_failed", "refused")));
    expect(await h.controller.start(command)).toEqual({
      ok: false,
      failure: { code: "socket_failed", diagnostic: "refused" },
    });
    expect(h.audio.closeCalls).toBe(1);
    expect(h.controller.activeSessionId).toBeNull();
  });

  it("aborts a pending gateway connection on Stop and resolves after cleanup", async () => {
    const h = harness(
      (options) =>
        new Promise<GatewayConnection>((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new CaptionsError("startup_failed", "aborted")));
        }),
    );
    const starting = h.controller.start(command);
    await vi.waitFor(() => expect(h.gatewayOptions().signal.aborted).toBe(false));
    await h.controller.stop("s1");
    expect(h.audio.closeCalls).toBe(1);
    expect((await starting).ok).toBe(false);
  });

  it("bounds startup audio, emits a timing-only overflow gap, then flushes retained frames in order", async () => {
    const pending: { resolve?: (gateway: GatewayConnection) => void } = {};
    const h = harness(
      () =>
        new Promise<GatewayConnection>((resolve) => {
          pending.resolve = resolve;
        }),
    );
    const starting = h.controller.start(command);
    await vi.waitFor(() => expect(h.audioHandlers()).toBeDefined());
    const first = audioFrame(0);
    h.audioHandlers().onFrame(first);
    h.audioHandlers().onFrame(audioFrame(1));
    h.audioHandlers().onFrame(audioFrame(2));
    h.audioHandlers().onFrame(audioFrame(3)); // four * 320 bytes exceeds the 1024-byte test limit

    // The first captured frame also reports the capture-clock origin (Task 12).
    expect(h.emitted[0]).toMatchObject({ type: "offscreen.capture-clock", seq: 0 });
    expect(h.emitted).toContainEqual({
      target: "background",
      type: "offscreen.audio-gap",
      protocolVersion: 1,
      sessionId: "s1",
      seq: 1,
      gap: { reason: "buffer_overflow", startSeconds: 0, endSeconds: 0.01, firstSeq: 0, lastSeq: 0 },
    });
    expect([...new Uint8Array(first.pcm)]).toEqual(new Array(320).fill(0));

    const resolvePendingGateway = pending.resolve;
    if (resolvePendingGateway === undefined) throw new Error("gateway resolver was not registered");
    resolvePendingGateway(h.gateway);
    expect(await starting).toEqual({ ok: true });
    expect(h.gateway.sent.map((frame) => frame.seq)).toEqual([1, 2, 3]);
  });

  it("refuses a start for a session that was already stopped", async () => {
    const h = harness();
    await h.controller.stop("s1");
    expect((await h.controller.start(command)).ok).toBe(false);
    expect(h.audio.closeCalls).toBe(0);
  });

  it("drops transcript callbacks from a stopped session (stale guard)", async () => {
    const h = harness();
    await h.controller.start(command);
    const { onTranscript } = h.gatewayOptions();
    const event = {
      type: "final",
      sessionId: "s1",
      segmentId: "a",
      revision: 0,
      text: "hi",
      range: { startSeconds: 0, endSeconds: 1 },
    } as const;
    onTranscript(event);
    await h.controller.stop("s1");
    onTranscript(event);
    expect(h.emitted.filter((e) => e.type === "offscreen.transcript")).toHaveLength(1);
  });

  it("releases everything and reports when the socket closes mid-session", async () => {
    const h = harness();
    await h.controller.start(command);
    h.gatewayOptions().onClosed(new CaptionsError("socket_failed", "closed"));
    await vi.waitFor(() => expect(h.emitted.some((e) => e.type === "offscreen.ended")).toBe(true));
    expect(h.audio.closeCalls).toBe(1);
    expect(h.gateway.closeCalls).toBe(1);
    expect(h.emitted.at(-1)).toEqual({
      target: "background",
      type: "offscreen.ended",
      protocolVersion: 1,
      sessionId: "s1",
      seq: 0,
      outcome: { kind: "error", failure: { code: "socket_failed", diagnostic: "closed" } },
    });
  });

  it("reports capture ended by the browser (tab closed or capture revoked)", async () => {
    const h = harness();
    await h.controller.start(command);
    h.audioHandlers().onEnded(null);
    await vi.waitFor(() => expect(h.emitted.at(-1)?.type).toBe("offscreen.ended"));
    expect(h.audio.closeCalls).toBe(1);
  });

  it("still closes the socket and rejects with cleanup_failed when audio release throws", async () => {
    const h = harness();
    await h.controller.start(command);
    h.audio.close = () => Promise.reject(new Error("track.stop threw"));
    await expect(h.controller.stop("s1")).rejects.toMatchObject({ code: "cleanup_failed" });
    expect(h.gateway.closeCalls).toBe(1);
    expect(h.controller.activeSessionId).toBeNull();
    await expect(h.controller.stop("s1")).resolves.toBeUndefined(); // repeat Stop stays safe
  });

  it("sends heartbeats only while the session is live", async () => {
    vi.useFakeTimers();
    const h = harness();
    await h.controller.start(command);
    vi.advanceTimersByTime(2500);
    expect(h.emitted.filter((e) => e.type === "offscreen.heartbeat")).toHaveLength(2);
    await h.controller.stop("s1");
    vi.advanceTimersByTime(5000);
    expect(h.emitted.filter((e) => e.type === "offscreen.heartbeat")).toHaveLength(2);
  });
});

describe("OffscreenController protocol v1 events", () => {
  it("numbers one session's events 0, 1, 2, ... and every event passes the runtime schema", async () => {
    vi.useFakeTimers();
    const h = harness();
    await h.controller.start(command);
    const event = {
      type: "interim",
      sessionId: "s1",
      segmentId: "a",
      revision: 0,
      text: "hi",
      range: { startSeconds: 0, endSeconds: 1 },
    } as const;
    h.gatewayOptions().onTranscript(event);
    vi.advanceTimersByTime(1000);
    h.audioHandlers().onEnded(null);
    await vi.waitFor(() => expect(h.emitted.at(-1)?.type).toBe("offscreen.ended"));
    expect(h.emitted.map((e) => [e.type, e.seq])).toEqual([
      ["offscreen.transcript", 0],
      ["offscreen.heartbeat", 1],
      ["offscreen.ended", 2],
    ]);
    for (const emitted of h.emitted) expect(offscreenEventSchema.safeParse(emitted).success).toBe(true);
  });

  it("reports the capture-clock origin with the first frame and once more when 2 s of audio refine it (Task 12)", async () => {
    const audio = new FakeAudio();
    const emitted: OffscreenEvent[] = [];
    let handlers: TabAudioHandlers | null = null;
    let now = 1_000_000;
    const controller = new OffscreenController({
      openTabAudio: (_streamId, h) => {
        handlers = h;
        return Promise.resolve(audio);
      },
      openGateway: () => Promise.resolve(new FakeGateway()),
      emit: (event) => emitted.push(event),
      report: () => undefined,
      heartbeatMs: 60_000,
      audioQueueLimits: { maxBytes: 1 << 20, maxDurationMs: 60_000 },
      clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => undefined },
    });
    await controller.start(command);
    const onFrame = (seq: number, deliveryDelayMs: number): void => {
      const frame = audioFrame(seq, 1_600); // 100 ms frames
      now = 1_000_000 + ((frame.startSample + frame.sampleCount) / 16) + deliveryDelayMs;
      (handlers as TabAudioHandlers | null)?.onFrame(frame);
    };
    onFrame(0, 30); // first frame arrives 30 ms late
    for (let seq = 1; seq < 25; seq += 1) onFrame(seq, seq === 7 ? 4 : 20); // best delivery: 4 ms
    const clocks = emitted.filter((event) => event.type === "offscreen.capture-clock");
    expect(clocks.map((event) => (event.type === "offscreen.capture-clock" ? event.captureOriginEpochMs : null))).toEqual([
      1_000_030, 1_000_004,
    ]);
    for (const event of clocks) expect(offscreenEventSchema.safeParse(event).success).toBe(true);
    await controller.stop("s1");
  });
});
