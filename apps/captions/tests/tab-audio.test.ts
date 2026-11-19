import { describe, expect, it } from "vitest";
import {
  openTabAudio,
  type AudioContextLike,
  type RecorderLike,
  type SourceNodeLike,
  type StreamLike,
  type TabAudioDeps,
  type TrackLike,
} from "../src/offscreen/tab-audio";
import { CaptionsError } from "../src/session/session-state";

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
    createMediaStreamSource: () => source,
    resume: () => Promise.resolve(),
    close: () => {
      log.push("context:close");
      return Promise.resolve();
    },
  };
  const recorder: RecorderLike = {
    mimeType: "audio/webm",
    start: () => log.push("recorder:start"),
    stop: () => log.push("recorder:stop"),
  };
  return {
    deps: {
      getUserMedia: () => Promise.resolve(stream),
      createAudioContext: () => context,
      createRecorder: () => recorder,
    },
    tracks,
    log,
    destination,
  };
}

describe("openTabAudio (C-2)", () => {
  it("routes captured audio to the output destination so the tab stays audible", async () => {
    const f = fakes();
    await openTabAudio("id", f.deps, { onChunk: () => undefined, onEnded: () => undefined });
    expect(f.log).toContain("connect:destination");
  });

  it("close stops recorder, disconnects graph, stops every track and closes the context, once", async () => {
    const f = fakes();
    const audio = await openTabAudio("id", f.deps, { onChunk: () => undefined, onEnded: () => undefined });
    f.log.length = 0;
    await Promise.all([audio.close(), audio.close()]);
    await audio.close();
    expect(f.log).toEqual(["recorder:stop", "disconnect", "context:close"]);
    expect(f.tracks.map((t) => t.stopped)).toEqual([1, 1]);
  });

  it("maps NotAllowedError to capture_denied", async () => {
    const f = fakes();
    const denied = new Error("Permission denied");
    denied.name = "NotAllowedError";
    const promise = openTabAudio("id", { ...f.deps, getUserMedia: () => Promise.reject(denied) }, {
      onChunk: () => undefined,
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
        createRecorder: () => {
          throw new Error("no recorder");
        },
      },
      { onChunk: () => undefined, onEnded: () => undefined },
    );
    await expect(promise).rejects.toMatchObject({ code: "capture_unavailable" });
    expect(f.tracks.map((t) => t.stopped)).toEqual([1, 1]);
    expect(f.log).toContain("context:close");
  });

  it("reports a browser-ended track once and not after close", async () => {
    const f = fakes();
    let ended = 0;
    const audio = await openTabAudio("id", f.deps, { onChunk: () => undefined, onEnded: () => (ended += 1) });
    f.tracks[0]?.end();
    f.tracks[1]?.end();
    expect(ended).toBe(1);

    const g = fakes();
    let endedAfterClose = 0;
    const closed = await openTabAudio("id", g.deps, {
      onChunk: () => undefined,
      onEnded: () => (endedAfterClose += 1),
    });
    await closed.close();
    g.tracks[0]?.end();
    expect(endedAfterClose).toBe(0);
    await audio.close();
  });
});
