// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MediaBridge, SEEK_TIMEOUT_MS, type MediaPortLike } from "../src/background/media-bridge";
import { runMediaContent, type ContentPortLike } from "../src/media/media-content";
import { findDemoMedia, observeMediaElement, seekMediaElement } from "../src/media/media-observer";
import { isDemoMediaUrl } from "../src/media/demo-origin";
import { mediaCommandSchema, mediaEventSchema, type MediaCommand, type MediaEvent } from "../src/protocol/media-messages";
import { offscreenEventSchema, panelCommandSchema, panelEventSchema, snapshotSchema } from "../src/protocol/runtime-messages";

/** A jsdom <video> whose playback state is controlled by the test (jsdom does not play media). */
function stubVideo(state: { paused?: boolean; readyState?: number; duration?: number } = {}): HTMLVideoElement & {
  set(next: { paused?: boolean; ended?: boolean; seeking?: boolean; readyState?: number }): void;
  playCalls: number;
  pauseCalls: number;
} {
  const video = document.createElement("video");
  video.setAttribute("data-captions-demo-media", "");
  const values = { paused: state.paused ?? true, ended: false, seeking: false, readyState: state.readyState ?? 4 };
  for (const key of ["paused", "ended", "seeking", "readyState"] as const) {
    Object.defineProperty(video, key, { configurable: true, get: () => values[key] });
  }
  Object.defineProperty(video, "duration", { configurable: true, get: () => state.duration ?? 90 });
  let currentTime = 0;
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value;
    },
  });
  const stub = Object.assign(video, {
    playCalls: 0,
    pauseCalls: 0,
    set(next: Partial<typeof values>) {
      Object.assign(values, next);
    },
  });
  stub.play = () => {
    stub.playCalls += 1;
    return Promise.resolve();
  };
  stub.pause = () => {
    stub.pauseCalls += 1;
  };
  return stub;
}

/** Two connected in-memory port ends, like `runtime.connect`. Disconnect fires only on the other end. */
function portPair(): { content: ContentPortLike & { closed: boolean }; worker: MediaPortLike & { closed: boolean } } {
  const toContent: ((message: unknown) => void)[] = [];
  const toWorker: ((message: unknown) => void)[] = [];
  const contentGone: (() => void)[] = [];
  const workerGone: (() => void)[] = [];
  const content = {
    closed: false,
    postMessage: (message: MediaEvent) => {
      for (const listener of toWorker) listener(structuredClone(message));
    },
    disconnect: () => {
      content.closed = true;
      for (const listener of workerGone) listener();
    },
    onMessage: { addListener: (listener: (message: unknown) => void) => void toContent.push(listener) },
    onDisconnect: { addListener: (listener: () => void) => void contentGone.push(listener) },
  };
  const worker = {
    closed: false,
    postMessage: (message: MediaCommand) => {
      for (const listener of toContent) listener(structuredClone(message));
    },
    disconnect: () => {
      worker.closed = true;
      for (const listener of contentGone) listener();
    },
    onMessage: { addListener: (listener: (message: unknown) => void) => void toWorker.push(listener) },
    onDisconnect: { addListener: (listener: () => void) => void workerGone.push(listener) },
  };
  return { content, worker };
}

describe("demo media adapter (C-9)", () => {
  it("accepts only the controlled demo origins", () => {
    expect(isDemoMediaUrl("http://127.0.0.1:5173/?narration=local")).toBe(true);
    expect(isDemoMediaUrl("http://localhost:5173/")).toBe(true);
    expect(isDemoMediaUrl("http://127.0.0.1:5174/")).toBe(false);
    expect(isDemoMediaUrl("https://example.com/")).toBe(false);
    expect(isDemoMediaUrl(undefined)).toBe(false);
  });

  it("finds exactly one verified element", () => {
    const root = document.createElement("div");
    expect(findDemoMedia(root)).toEqual({ ok: false, reason: "no_media_element" });
    root.append(stubVideo());
    expect(findDemoMedia(root).ok).toBe(true);
    root.append(stubVideo());
    expect(findDemoMedia(root)).toEqual({ ok: false, reason: "multiple_media_elements" });
  });

  it("reports play, pause, seek and rate changes without changing playback", () => {
    const video = stubVideo();
    const reports: unknown[] = [];
    let now = 1_000;
    const detach = observeMediaElement(video, (state) => reports.push(state), () => now);
    video.set({ paused: false });
    now = 2_000;
    video.dispatchEvent(new Event("playing"));
    video.currentTime = 12;
    video.dispatchEvent(new Event("seeking"));
    video.dispatchEvent(new Event("seeked"));
    video.playbackRate = 1.5;
    video.dispatchEvent(new Event("ratechange"));
    video.set({ paused: true });
    video.dispatchEvent(new Event("pause"));
    expect(reports).toEqual([
      { cause: "observed", wallClockMs: 1_000, mediaSeconds: 0, playbackRate: 1, playing: false },
      { cause: "playing", wallClockMs: 2_000, mediaSeconds: 0, playbackRate: 1, playing: true },
      { cause: "seeking", wallClockMs: 2_000, mediaSeconds: 12, playbackRate: 1, playing: false },
      { cause: "seeked", wallClockMs: 2_000, mediaSeconds: 12, playbackRate: 1, playing: true },
      { cause: "ratechange", wallClockMs: 2_000, mediaSeconds: 12, playbackRate: 1.5, playing: true },
      { cause: "pause", wallClockMs: 2_000, mediaSeconds: 12, playbackRate: 1.5, playing: false },
    ]);
    expect(video.playCalls + video.pauseCalls).toBe(0);
    detach();
    detach();
    video.dispatchEvent(new Event("playing"));
    expect(reports).toHaveLength(6);
  });

  it("seeks by setting currentTime only, clamped to the duration, and refuses before metadata", () => {
    const video = stubVideo({ duration: 90 });
    expect(seekMediaElement(video, 12.5)).toEqual({ ok: true, mediaSeconds: 12.5 });
    expect(video.currentTime).toBe(12.5);
    expect(seekMediaElement(video, 400)).toEqual({ ok: true, mediaSeconds: 90 });
    expect(video.playCalls + video.pauseCalls).toBe(0);
    const loading = stubVideo({ readyState: 0 });
    expect(seekMediaElement(loading, 3)).toEqual({ ok: false, reason: "not_seekable" });
  });
});

describe("media protocol schemas (C-9)", () => {
  it("rejects malformed media events and commands", () => {
    const state = { cause: "playing", wallClockMs: 1, mediaSeconds: 2, playbackRate: 1, playing: true };
    const base = { type: "media.state", protocolVersion: 1, sessionId: "s1", seq: 0, state };
    expect(mediaEventSchema.safeParse(base).success).toBe(true);
    expect(mediaEventSchema.safeParse({ ...base, protocolVersion: 2 }).success).toBe(false);
    expect(mediaEventSchema.safeParse({ ...base, state: { ...state, mediaSeconds: -1 } }).success).toBe(false);
    expect(mediaEventSchema.safeParse({ ...base, state: { ...state, cause: "timeupdate" } }).success).toBe(false);
    expect(mediaEventSchema.safeParse({ ...base, state: { ...state, playbackRate: Number.NaN } }).success).toBe(false);
    expect(mediaEventSchema.safeParse({ ...base, seq: -1 }).success).toBe(false);
    expect(mediaEventSchema.safeParse({ ...base, extra: true, sessionId: "" }).success).toBe(false);
    expect(
      mediaCommandSchema.safeParse({ type: "media.seek", protocolVersion: 1, sessionId: "s1", requestId: 0, mediaSeconds: 3 }).success,
    ).toBe(true);
    expect(
      mediaCommandSchema.safeParse({ type: "media.seek", protocolVersion: 1, sessionId: "s1", requestId: 0, mediaSeconds: Infinity })
        .success,
    ).toBe(false);
  });

  it("validates the panel navigation request and reply and the capture-clock event", () => {
    const navigate = { type: "media.navigate", protocolVersion: 1, requestId: 3, sessionId: "s1", blockId: "s1:caption:seg-1" };
    expect(panelCommandSchema.safeParse(navigate).success).toBe(true);
    expect(panelCommandSchema.safeParse({ ...navigate, blockId: "" }).success).toBe(false);
    const reply = { type: "media.navigation", protocolVersion: 1, requestId: 3, blockId: "b", outcome: { kind: "moved", mediaSeconds: 12 } };
    expect(panelEventSchema.safeParse(reply).success).toBe(true);
    expect(panelEventSchema.safeParse({ ...reply, outcome: { kind: "failed", reason: "teleported" } }).success).toBe(false);
    const clock = { target: "background", protocolVersion: 1, sessionId: "s1", seq: 0, type: "offscreen.capture-clock", captureOriginEpochMs: 1 };
    expect(offscreenEventSchema.safeParse(clock).success).toBe(true);
    expect(offscreenEventSchema.safeParse({ ...clock, captureOriginEpochMs: Number.NaN }).success).toBe(false);
    const entry = { kind: "caption", id: "c", segmentId: "seg-1", revision: 0, text: "x", range: { startSeconds: 0, endSeconds: 1 } };
    const view = { sessionId: "s1", interim: [], entries: [{ ...entry, media: { status: "mapped", startSeconds: 4, endSeconds: 3 } }], omittedEntryCount: 0 };
    expect(snapshotSchema.safeParse({ state: { phase: "stopped", reason: null }, transcript: view }).success).toBe(false);
  });
});

describe("content script and service-worker bridge (C-9)", () => {
  function setup(root: ParentNode) {
    const { content, worker } = portPair();
    runMediaContent({ port: content, root, now: () => 5_000, report: () => undefined });
    const timers: (() => void)[] = [];
    const received: { sessionId: string; type: string; seq?: number }[] = [];
    const detached: string[] = [];
    const bridge = new MediaBridge({
      describeTab: () => Promise.resolve({ url: "http://127.0.0.1:5173/" }),
      inject: () => Promise.resolve(),
      now: () => 9_000,
      timers: {
        setTimeout: (callback) => timers.push(callback),
        clearTimeout: () => undefined,
      },
      report: () => undefined,
    });
    bridge.bind({
      handleMediaEvent: (sessionId, event) => received.push({ sessionId, type: event.type, seq: event.seq }),
      handleMediaDetached: (sessionId) => detached.push(sessionId),
    });
    return { content, worker, bridge, timers, received, detached };
  }

  it("observes, seeks on request and releases the element", async () => {
    const root = document.createElement("div");
    const video = stubVideo();
    root.append(video);
    const h = setup(root);
    h.bridge.attach("s1", 7);
    expect(h.bridge.acceptPort(h.worker, { tabId: 7, url: "http://127.0.0.1:5173/" })).toBe(true);
    expect(h.received).toEqual([{ sessionId: "s1", type: "media.state", seq: 0 }]);
    await expect(h.bridge.seek("s1", 12)).resolves.toEqual({ ok: true, mediaSeconds: 12 });
    expect(video.currentTime).toBe(12);
    expect(video.playCalls + video.pauseCalls).toBe(0);
    h.bridge.detach("s1");
    expect(h.content.closed || h.worker.closed).toBe(true);
    video.dispatchEvent(new Event("playing"));
    expect(h.received).toHaveLength(1); // nothing after release (jsdom fires no seek events for the stub)
    expect(h.detached).toEqual([]);
  });

  it("refuses ports from another tab or origin and reports a page that has no video", () => {
    const h = setup(document.createElement("div"));
    h.bridge.attach("s1", 7);
    const other = portPair();
    expect(h.bridge.acceptPort(other.worker, { tabId: 8, url: "http://127.0.0.1:5173/" })).toBe(false);
    expect(h.bridge.acceptPort(portPair().worker, { tabId: 7, url: "https://example.com/" })).toBe(false);
    expect(h.bridge.acceptPort(h.worker, { tabId: 7, url: "http://localhost:5173/" })).toBe(true);
    expect(h.received).toEqual([{ sessionId: "s1", type: "media.unavailable", seq: 0 }]);
  });

  it("reports a page disconnect as a detach and answers a pending seek with no_response", async () => {
    const root = document.createElement("div");
    root.append(stubVideo());
    const h = setup(root);
    h.bridge.attach("s1", 7);
    h.bridge.acceptPort(h.worker, { tabId: 7, url: "http://127.0.0.1:5173/" });
    h.content.disconnect(); // page navigated away
    expect(h.detached).toEqual(["s1"]);
    await expect(h.bridge.seek("s1", 3)).resolves.toEqual({ ok: false, reason: "no_response" });
    expect(SEEK_TIMEOUT_MS).toBeGreaterThan(0);
  });
});
