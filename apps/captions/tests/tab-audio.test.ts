import { describe, expect, it } from "vitest";
import {
  openTabAudio,
  type AudioContextLike,
  type Pcm16WorkletLike,
  type SourceNodeLike,
  type StreamLike,
  type TabAudioDeps,
  type TrackLike,
} from "../src/offscreen/tab-audio";
import { CaptionsError } from "../src/session/session-state";
import type { Pcm16AudioFrame } from "../src/audio/audio-frame";

class FakeTrack implements TrackLike {
  stopped = 0;
  readonly #ended: (() => void)[] = [];
  stop(): void {
    this.stopped += 1;
  }
  addEventListener(_type: "ended", listener: () => void): void {
    this.#ended.push(listener);
  }
  end(): void {
    for (const listener of this.#ended) listener();
  }
}

function fakes(): {
  deps: TabAudioDeps;
  tracks: FakeTrack[];
  log: string[];
  destination: object;
} {
  const tracks = [new FakeTrack(), new FakeTrack()];
  const log: string[] = [];
  const destination = {};
  const stream: StreamLike = { getTracks: () => tracks };
  const source: SourceNodeLike = {
    connect: (target) => {
      log.push(target === destination ? "connect:destination" : "connect:other");
      return target;
    },
    disconnect: () => log.push("disconnect"),
  };
  const context: AudioContextLike = {
    destination,
    sampleRate: 48_000,
    createMediaStreamSource: () => source,
    resume: () => Promise.resolve(),
    close: () => {
      log.push("context:close");
      return Promise.resolve();
    },
  };
  const worklet: Pcm16WorkletLike = {
    input: { kind: "worklet" },
    disconnect: () => log.push("worklet:disconnect"),
  };
  return {
    deps: {
      getUserMedia: () => Promise.resolve(stream),
      createAudioContext: () => context,
      createPcm16Worklet: () => Promise.resolve(worklet),
    },
    tracks,
    log,
    destination,
  };
}

describe("openTabAudio (C-2)", () => {
  it("routes captured audio to the output destination so the tab stays audible", async () => {
    const f = fakes();
    await openTabAudio("id", f.deps, { onFrame: () => undefined, onEnded: () => undefined });
    expect(f.log).toContain("connect:destination");
    expect(f.log).toContain("connect:other");
  });

  it("close disconnects the worklet and graph, stops every track and closes the context, once", async () => {
    const f = fakes();
    const audio = await openTabAudio("id", f.deps, { onFrame: () => undefined, onEnded: () => undefined });
    f.log.length = 0;
    await Promise.all([audio.close(), audio.close()]);
    await audio.close();
    expect(f.log).toEqual(["worklet:disconnect", "disconnect", "context:close"]);
    expect(f.tracks.map((t) => t.stopped)).toEqual([1, 1]);
  });

  it("maps NotAllowedError to capture_denied", async () => {
    const f = fakes();
    const denied = new Error("Permission denied");
    denied.name = "NotAllowedError";
    const promise = openTabAudio("id", { ...f.deps, getUserMedia: () => Promise.reject(denied) }, {
      onFrame: () => undefined,
      onEnded: () => undefined,
    });
    await expect(promise).rejects.toMatchObject({ code: "capture_denied" });
    await expect(promise).rejects.toBeInstanceOf(CaptionsError);
  });

  it("releases already-opened resources when the pipeline fails to start", async () => {
    const f = fakes();
    const promise = openTabAudio(
      "id",
      {
        ...f.deps,
        createPcm16Worklet: () => {
          throw new Error("no worklet");
        },
      },
      { onFrame: () => undefined, onEnded: () => undefined },
    );
    await expect(promise).rejects.toMatchObject({ code: "capture_unavailable" });
    expect(f.tracks.map((t) => t.stopped)).toEqual([1, 1]);
    expect(f.log).toContain("context:close");
  });

  it("reports a browser-ended track once and not after close", async () => {
    const f = fakes();
    let ended = 0;
    const audio = await openTabAudio("id", f.deps, { onFrame: () => undefined, onEnded: () => (ended += 1) });
    f.tracks[0]?.end();
    f.tracks[1]?.end();
    expect(ended).toBe(1);

    const g = fakes();
    let endedAfterClose = 0;
    const closed = await openTabAudio("id", g.deps, {
      onFrame: () => undefined,
      onEnded: () => (endedAfterClose += 1),
    });
    await closed.close();
    g.tracks[0]?.end();
    expect(endedAfterClose).toBe(0);
    await audio.close();
  });

  it("reports negotiated PCM16 mono format and forwards only live worklet frames", async () => {
    const f = fakes();
    const captured: { handler?: (frame: Pcm16AudioFrame) => void } = {};
    const frames: Pcm16AudioFrame[] = [];
    const ended: CaptionsError[] = [];
    const audio = await openTabAudio(
      "id",
      {
        ...f.deps,
        createPcm16Worklet: (_context, onFrame) => {
          captured.handler = onFrame;
          return f.deps.createPcm16Worklet(_context, onFrame, () => undefined);
        },
      },
      { onFrame: (frame) => frames.push(frame), onEnded: (error) => error !== null && ended.push(error) },
    );
    expect(audio.format).toEqual({ encoding: "pcm_s16le", sampleRateHz: 48_000, channels: 1 });
    const frame: Pcm16AudioFrame = {
      type: "pcm16.frame",
      seq: 0,
      startSample: 0,
      sampleCount: 2,
      sampleRateHz: 48_000,
      pcm: new ArrayBuffer(4),
    };
    const frameHandler = captured.handler;
    if (frameHandler === undefined) throw new Error("frame handler was not registered");
    frameHandler(frame);
    expect(frames).toEqual([frame]);
    frameHandler({ ...frame, seq: 2, startSample: 4, pcm: new ArrayBuffer(4) });
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ code: "capture_unavailable" });
    expect(frames).toEqual([frame]);
    await audio.close();
    frameHandler(frame);
    expect(frames).toEqual([frame]);
  });
});
