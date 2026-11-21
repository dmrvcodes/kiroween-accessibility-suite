import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayConnection } from "../src/offscreen/gateway-connection";
import { OffscreenController, type GatewayOpenOptions } from "../src/offscreen/offscreen-controller";
import type { TabAudio, TabAudioHandlers } from "../src/offscreen/tab-audio";
import { offscreenEventSchema, type OffscreenEvent } from "../src/protocol/runtime-messages";
import { CaptionsError } from "../src/session/session-state";

class FakeAudio implements TabAudio {
  readonly encoding = "audio/webm;codecs=opus";
  closeCalls = 0;
  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }
}

class FakeGateway implements GatewayConnection {
  readonly sent: Blob[] = [];
  closeCalls = 0;
  sendAudio(chunk: Blob): void {
    this.sent.push(chunk);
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

const command = { sessionId: "s1", streamId: "id", gatewayUrl: "ws://127.0.0.1:1/stream" } as const;

afterEach(() => {
  vi.useRealTimers();
});

describe("OffscreenController (C-2)", () => {
  it("starts, forwards audio, and on Stop closes audio and socket exactly once", async () => {
    const h = harness();
    expect(await h.controller.start(command)).toEqual({ ok: true });
    h.audioHandlers().onChunk(new Blob(["x"]));
    expect(h.gateway.sent).toHaveLength(1);

    await h.controller.stop("s1");
    await h.controller.stop("s1");
    expect(h.audio.closeCalls).toBe(1);
    expect(h.gateway.closeCalls).toBe(1);
    expect(h.controller.activeSessionId).toBeNull();

    h.audioHandlers().onChunk(new Blob(["late"]));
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
});
