import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import type { OffscreenEvent, OffscreenResult, SessionSnapshot } from "../src/protocol/runtime-messages";
import { snapshotSchema } from "../src/protocol/runtime-messages";
import {
  SessionCoordinator,
  type CoordinatorPorts,
  type MediaObserverPort,
  type OffscreenStartRequest,
  type SeekResult,
  type TranscriptSink,
} from "../src/session/session-coordinator";
import type { MediaTimeline } from "../src/media/time-mapping";
import { captionBlockId, toAccessibleDocument, type TranscriptState } from "../src/transcript/transcript-reducer";
import { mapCaptureRange } from "../src/media/time-mapping";

class Ports implements CoordinatorPorts {
  readonly published: SessionSnapshot[] = [];
  readonly reported: unknown[] = [];
  getCredential = (): Promise<string | null> => Promise.resolve("credential");
  credentialRejected = (): Promise<void> => Promise.resolve();
  getStreamId = (): Promise<string> => Promise.resolve("stream");
  startOffscreen = (_request: OffscreenStartRequest): Promise<OffscreenResult> => Promise.resolve({ ok: true });
  stopOffscreen = (): Promise<void> => Promise.resolve();
  publish = (snapshot: SessionSnapshot): void => void this.published.push(snapshot);
  newSessionId = (): string => "s1";
  report = (error: unknown): void => void this.reported.push(error);
}

class FakeMedia implements MediaObserverPort {
  readonly attached: [string, number][] = [];
  readonly detached: string[] = [];
  readonly seeks: number[] = [];
  result: SeekResult | null = null;
  attach(sessionId: string, tabId: number): void {
    this.attached.push([sessionId, tabId]);
  }
  detach(sessionId: string): void {
    this.detached.push(sessionId);
  }
  seek(_sessionId: string, mediaSeconds: number): Promise<SeekResult> {
    this.seeks.push(mediaSeconds);
    return Promise.resolve(this.result ?? { ok: true, mediaSeconds });
  }
}

class RecordingSink implements TranscriptSink {
  readonly timelines: (MediaTimeline | null)[] = [];
  sessionStarted(): void {}
  transcriptChanged(): void {}
  sessionEnded(): void {}
  mediaChanged(_sessionId: string, timeline: MediaTimeline | null): void {
    this.timelines.push(timeline);
  }
}

let seq = 0;
const offscreen = (body: Record<string, unknown>): OffscreenEvent =>
  ({ target: "background", protocolVersion: PROTOCOL_VERSION, sessionId: "s1", seq: seq++, ...body }) as OffscreenEvent;
const final = (segmentId: string, startSeconds: number, endSeconds: number): OffscreenEvent =>
  offscreen({
    type: "offscreen.transcript",
    event: { type: "final", sessionId: "s1", segmentId, revision: 0, text: `Caption ${segmentId}`, range: { startSeconds, endSeconds } },
  });
const report = (mediaSeq: number, cause: "playing" | "pause" | "seeked", wallClockMs: number, mediaSeconds: number, playing: boolean) =>
  ({ type: "media.state", seq: mediaSeq, state: { cause, wallClockMs, mediaSeconds, playbackRate: 1, playing } }) as const;

async function streaming() {
  seq = 0;
  const ports = new Ports();
  const media = new FakeMedia();
  const sink = new RecordingSink();
  const coordinator = new SessionCoordinator(ports, "ws://127.0.0.1:1/stream", { media, sink });
  await coordinator.start(4);
  return { ports, media, sink, coordinator, latest: () => ports.published.at(-1) ?? coordinator.getSnapshot() };
}

describe("media time mapping in the coordinator (C-9, C-13)", () => {
  it("attaches on streaming, maps finals once the capture origin is known and navigates only mapped captions", async () => {
    const h = await streaming();
    expect(h.media.attached).toEqual([["s1", 4]]);
    expect(h.coordinator.getSnapshot().media).toEqual({ status: "none" });

    // A report before the capture origin is kept and applied once the origin arrives.
    h.coordinator.handleMediaEvent("s1", report(0, "playing", 101_000, 10, true));
    await h.coordinator.handleOffscreenEvent(offscreen({ type: "offscreen.capture-clock", captureOriginEpochMs: 100_000 }));
    await h.coordinator.handleOffscreenEvent(final("seg-1", 2, 4));
    h.coordinator.handleMediaEvent("s1", report(1, "pause", 106_000, 15, false));
    await h.coordinator.handleOffscreenEvent(final("seg-2", 4, 7)); // crosses the pause at capture 6 s

    const snapshot = h.latest();
    expect(snapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.media).toEqual({ status: "observing" });
    const [first, second] = snapshot.transcript.entries;
    expect(first?.kind === "caption" ? first.media : null).toEqual({ status: "mapped", startSeconds: 11, endSeconds: 13 });
    expect(second?.kind === "caption" ? second.media : null).toEqual({ status: "unmapped", reason: "paused" });

    await expect(h.coordinator.navigateToBlock("s1", captionBlockId("s1", "seg-1"))).resolves.toEqual({ kind: "moved", mediaSeconds: 11 });
    await expect(h.coordinator.navigateToBlock("s1", captionBlockId("s1", "seg-2"))).resolves.toEqual({
      kind: "failed",
      reason: "unmapped",
    });
    await expect(h.coordinator.navigateToBlock("s1", "s1:caption:nope")).resolves.toEqual({ kind: "failed", reason: "unknown_block" });
    await expect(h.coordinator.navigateToBlock("other", captionBlockId("s1", "seg-1"))).resolves.toEqual({
      kind: "failed",
      reason: "not_observing",
    });
    expect(h.media.seeks).toEqual([11]);

    // The archive receives every timeline change, so saved blocks use media time when mapped.
    const timeline = h.sink.timelines.at(-1) ?? null;
    const transcript = h.coordinator.getTranscript() as TranscriptState;
    const document = toAccessibleDocument(transcript, {
      title: "Demo",
      sourceUrl: "http://127.0.0.1:5173/",
      clock: { now: () => new Date("2026-11-25T00:00:00Z") },
      mapMedia: (range) => mapCaptureRange(timeline, range),
    });
    expect(document.ok && document.value.blocks.map((block) => [block.id, block.source.sourceType, block.source.startSeconds])).toEqual([
      ["s1:caption:seg-1", "media", 11],
      ["s1:caption:seg-2", "transcript", 4],
    ]);
  });

  it("drops duplicate media reports, detaches on stop and refuses navigation afterwards", async () => {
    const h = await streaming();
    await h.coordinator.handleOffscreenEvent(offscreen({ type: "offscreen.capture-clock", captureOriginEpochMs: 0 }));
    h.coordinator.handleMediaEvent("s1", report(0, "playing", 0, 0, true));
    const before = h.coordinator.getSnapshot();
    h.coordinator.handleMediaEvent("s1", report(0, "pause", 1_000, 1, false));
    expect(h.coordinator.getSnapshot()).toEqual(before);
    expect(String(h.ports.reported.at(-1))).toContain("duplicate");
    await h.coordinator.handleOffscreenEvent(final("seg-1", 1, 2));
    await h.coordinator.stop("s1");
    expect(h.media.detached).toEqual(["s1"]);
    await expect(h.coordinator.navigateToBlock("s1", captionBlockId("s1", "seg-1"))).resolves.toEqual({
      kind: "failed",
      reason: "not_observing",
    });
  });

  it("shows a detached page and an unavailable element as media states", async () => {
    const h = await streaming();
    h.coordinator.handleMediaEvent("s1", { type: "media.unavailable", seq: 0, reason: "no_media_element" });
    expect(h.coordinator.getSnapshot().media).toEqual({ status: "unavailable" });
    const g = await streaming();
    g.coordinator.handleMediaEvent("s1", report(0, "playing", 0, 0, true));
    g.coordinator.handleMediaDetached("s1", 5_000);
    expect(g.coordinator.getSnapshot().media).toEqual({ status: "detached" });
  });
});
