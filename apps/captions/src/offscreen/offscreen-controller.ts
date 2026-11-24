/**
 * Owns the one active capture session inside the offscreen document (C-1, C-2, C-5).
 *
 * Resource order on release: reconnect timers and any pending attempt, queued PCM, AudioWorklet/audio
 * graph, tracks and AudioContext first, then the socket, so no audio is sent after capture stops.
 * Release is idempotent and runs exactly once per session.
 *
 * A Stop that races with Start aborts the pending gateway connection, waits for the start
 * attempt to settle and resolves only after everything the attempt opened is released.
 *
 * Reconnect (Task 10). After the session is streaming, a gateway loss that `isRetryableLoss`
 * accepts keeps capture and playback alive, reports `offscreen.connection-lost` and runs the
 * bounded `ReconnectPolicy` with the injected clock and random source. Each attempt opens a new
 * gateway stream (same extension session ID and credential, new socket and sequence guard).
 * - Stream identity: every stream has a generation number (0 = first). Callbacks of any other
 *   generation are ignored. Segment IDs of generation g > 0 are rewritten to `c<g>:<id>`, because
 *   every gateway stream restarts at `seg-1`; finals of different streams never collide.
 * - Replay window: frames sent on the lost stream and not yet confirmed by a final go back to the
 *   head of the bounded queue, followed by frames captured during the outage. The queue bound
 *   (Task 4: 5 s / 512 KiB) is the replay window; frames pushed out are lost. After reconnect the
 *   retained frames are resent in capture order.
 * - Gaps: lost frames, and provisional speech of the lost stream whose audio already left the
 *   window, become `connection_lost` gaps with exact capture ranges. They are merged and emitted
 *   once when the reconnect resolves (restored, exhausted or capture ended).
 * - Exhaustion: everything still queued is reported as a gap, all resources are released and the
 *   session ends with `reconnect_exhausted`. Nothing restarts without a new Start (C-1).
 */
import { createSequenceCounter, PROTOCOL_VERSION, type Pcm16Format } from "@accessibility/core/speech-protocol";
import { frameEndSeconds } from "../audio/audio-frame";
import { BoundedAudioQueue, type AudioGap, type AudioQueueLimits } from "../audio/bounded-audio-queue";
import type { OffscreenEvent, OffscreenEventBody, OffscreenResult } from "../protocol/runtime-messages";
import { CaptionsError, type CaptionFailure } from "../session/session-state";
import type { TranscriptEvent } from "../transcript/transcript-reducer";
import { connectionLossOf, type GatewayConnection, type GatewayConnectionOptions } from "./gateway-connection";
import {
  DEFAULT_RECONNECT_POLICY,
  isRetryableLoss,
  nextReconnect,
  validateReconnectPolicy,
  type RandomSource,
  type ReconnectPolicy,
} from "./reconnect-policy";
import type { TabAudio, TabAudioHandlers } from "./tab-audio";

export type GatewayOpenOptions = Pick<
  GatewayConnectionOptions,
  "url" | "sessionId" | "credential" | "format" | "signal" | "onTranscript" | "onClosed"
>;

/** Timers and time for the reconnect policy. Injected so tests can run a fake clock. */
export interface ReconnectClock {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface OffscreenControllerDeps {
  openTabAudio(streamId: string, handlers: TabAudioHandlers): Promise<TabAudio>;
  openGateway(options: GatewayOpenOptions): Promise<GatewayConnection>;
  /** Sends an event to the service worker. Events of one session carry `seq` 0, 1, 2, ... */
  emit(event: OffscreenEvent): void;
  report(error: unknown): void;
  readonly heartbeatMs: number;
  readonly audioQueueLimits: AudioQueueLimits;
  readonly reconnectPolicy?: ReconnectPolicy;
  readonly clock?: ReconnectClock;
  readonly random?: RandomSource;
}

export interface OffscreenStartCommand {
  readonly sessionId: string;
  readonly streamId: string;
  readonly gatewayUrl: string;
  /** Short-lived stream credential; passed to the gateway only, never emitted or reported. */
  readonly credential: string;
}

type EndOutcome = { readonly kind: "capture_ended" } | { readonly kind: "error"; readonly failure: CaptionFailure };

interface ReconnectRun {
  readonly lostAtMs: number;
  attemptsMade: number;
  timer: unknown;
  deadline: unknown;
  attempt: AbortController | null;
}

interface Slot {
  readonly sessionId: string;
  readonly command: OffscreenStartCommand;
  readonly abort: AbortController;
  audio: TabAudio | null;
  format: Pcm16Format | null;
  gateway: GatewayConnection | null;
  link: "starting" | "connected" | "reconnecting";
  /** Generation of the gateway stream whose callbacks are accepted. */
  generation: number;
  /** Highest generation handed out so far. */
  lastGeneration: number;
  heartbeat: ReturnType<typeof setInterval> | null;
  released: Promise<void> | null;
  started: Promise<unknown>;
  /** Sequence numbers for this session's events to the service worker. */
  readonly nextSeq: () => number;
  /** Frames waiting for a ready gateway stream. Its bound is also the replay window. */
  readonly audioQueue: BoundedAudioQueue;
  /** Frames sent on the current stream and not yet confirmed by a final. */
  readonly sent: BoundedAudioQueue;
  /** Start of each provisional segment of the current stream (rewritten segment ID -> seconds). */
  readonly pendingStarts: Map<string, number>;
  /** End of the latest captured frame. */
  captureEndSeconds: number;
  /** Wall-clock estimate of capture second 0 (Task 12): best so far and last sent. */
  captureOrigin: { best: number; sent: number; refined: boolean } | null;
  /** `connection_lost` gaps collected during a reconnect, disjoint and sorted. */
  lost: AudioGap[];
  reconnect: ReconnectRun | null;
}

/** Audio after which the capture-origin estimate is final. */
export const CAPTURE_ORIGIN_REFINE_SECONDS = 2;
/** A refined estimate is sent only when it is at least this much earlier. */
export const CAPTURE_ORIGIN_MIN_IMPROVEMENT_MS = 5;

const SYSTEM_CLOCK: ReconnectClock = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export class OffscreenController {
  readonly #deps: OffscreenControllerDeps;
  readonly #policy: ReconnectPolicy;
  readonly #clock: ReconnectClock;
  readonly #random: RandomSource;
  #slot: Slot | null = null;
  /** Session IDs whose stop arrived; a later start for them is refused. Bounded to recent IDs. */
  readonly #stopped: string[] = [];

  constructor(deps: OffscreenControllerDeps) {
    this.#deps = deps;
    this.#policy = validateReconnectPolicy(deps.reconnectPolicy ?? DEFAULT_RECONNECT_POLICY);
    this.#clock = deps.clock ?? SYSTEM_CLOCK;
    this.#random = deps.random ?? Math.random;
  }

  get activeSessionId(): string | null {
    return this.#slot?.sessionId ?? null;
  }

  async start(command: OffscreenStartCommand): Promise<OffscreenResult> {
    const { sessionId } = command;
    if (this.#stopped.includes(sessionId)) {
      return toResponse(new CaptionsError("startup_failed", "Session was stopped before it started."));
    }
    const previous = this.#slot;
    if (previous !== null) {
      // The coordinator starts a session only after the previous one was released, so a
      // remaining slot is stale. Release it before acquiring new resources (fail closed).
      try {
        await this.#stopSlot(previous);
      } catch (error: unknown) {
        this.#deps.report(error);
        return toResponse(error);
      }
    }

    const slot: Slot = {
      sessionId,
      command,
      abort: new AbortController(),
      audio: null,
      format: null,
      gateway: null,
      link: "starting",
      generation: 0,
      lastGeneration: 0,
      heartbeat: null,
      released: null,
      started: Promise.resolve(),
      nextSeq: createSequenceCounter(),
      audioQueue: new BoundedAudioQueue(this.#deps.audioQueueLimits),
      sent: new BoundedAudioQueue(this.#deps.audioQueueLimits),
      pendingStarts: new Map(),
      captureEndSeconds: 0,
      captureOrigin: null,
      lost: [],
      reconnect: null,
    };
    this.#slot = slot;
    const attempt = this.#run(slot);
    slot.started = attempt;
    return attempt;
  }

  /** Idempotent. Resolves after every resource of the session is released; rejects if release failed. */
  async stop(sessionId: string): Promise<void> {
    this.#rememberStopped(sessionId);
    const slot = this.#slot;
    if (slot === null || slot.sessionId !== sessionId) return;
    await this.#stopSlot(slot);
  }

  // ---- startup ------------------------------------------------------------------------

  async #run(slot: Slot): Promise<OffscreenResult> {
    try {
      const audio = await this.#deps.openTabAudio(slot.command.streamId, {
        onFrame: (frame) => {
          if (!this.#isLive(slot)) return;
          slot.captureEndSeconds = frameEndSeconds(frame);
          this.#trackCaptureOrigin(slot);
          if (slot.link === "reconnecting") {
            this.#recordLost(slot, slot.audioQueue.enqueue(frame, "connection_lost"));
            return;
          }
          const gaps = slot.audioQueue.enqueue(frame);
          for (const gap of gaps) this.#emit(slot, { type: "offscreen.audio-gap", gap });
          this.#flushAudio(slot);
        },
        onEnded: (error) => {
          void this.#endUnexpectedly(
            slot,
            error === null ? { kind: "capture_ended" } : { kind: "error", failure: error.toFailure() },
          );
        },
      });
      if (!this.#isLive(slot)) {
        await audio.close();
        throw stoppedDuringStartup();
      }
      slot.audio = audio;
      slot.format = audio.format;

      const gateway = await this.#openStream(slot, 0, slot.abort.signal);
      if (!this.#isLive(slot)) {
        gateway.close();
        throw stoppedDuringStartup();
      }
      slot.gateway = gateway;
      slot.link = "connected";
      this.#flushAudio(slot);
      slot.heartbeat = setInterval(() => {
        if (this.#isLive(slot)) this.#emit(slot, { type: "offscreen.heartbeat" });
      }, this.#deps.heartbeatMs);
      return { ok: true };
    } catch (error: unknown) {
      this.#deps.report(error);
      try {
        await this.#release(slot);
      } catch (cleanupError: unknown) {
        this.#deps.report(cleanupError);
        return toResponse(cleanupError);
      }
      return toResponse(error);
    }
  }

  #openStream(slot: Slot, generation: number, signal: AbortSignal): Promise<GatewayConnection> {
    const format = slot.format;
    if (format === null) return Promise.reject(new CaptionsError("startup_failed", "Audio format is unknown."));
    return this.#deps.openGateway({
      url: slot.command.gatewayUrl,
      sessionId: slot.sessionId,
      credential: slot.command.credential,
      format,
      signal,
      onTranscript: (event) => this.#onTranscript(slot, generation, event),
      onClosed: (error) => this.#onStreamLost(slot, generation, error),
    });
  }

  // ---- streaming ----------------------------------------------------------------------

  #isCurrentStream(slot: Slot, generation: number): boolean {
    return this.#isLive(slot) && slot.link === "connected" && slot.generation === generation;
  }

  #onTranscript(slot: Slot, generation: number, event: TranscriptEvent): void {
    if (!this.#isCurrentStream(slot, generation)) return;
    const segmentId = generation === 0 ? event.segmentId : `c${generation}:${event.segmentId}`;
    if (event.type === "final") {
      slot.pendingStarts.delete(segmentId);
      slot.sent.discardThrough(event.range.endSeconds);
    } else if (!slot.pendingStarts.has(segmentId)) {
      slot.pendingStarts.set(segmentId, event.range.startSeconds);
    }
    this.#emit(slot, { type: "offscreen.transcript", event: { ...event, segmentId } });
  }

  #onStreamLost(slot: Slot, generation: number, error: CaptionsError): void {
    if (!this.#isCurrentStream(slot, generation)) return;
    const loss = connectionLossOf(error);
    if (loss === null || !isRetryableLoss(loss)) {
      void this.#endUnexpectedly(slot, { kind: "error", failure: error.toFailure() });
      return;
    }
    this.#deps.report(error);
    this.#beginReconnect(slot);
  }

  #flushAudio(slot: Slot): void {
    while (this.#isLive(slot) && slot.link === "connected" && slot.gateway !== null) {
      const frame = slot.audioQueue.shift();
      if (frame === undefined) return;
      // Delivered audio older than the window is presumed transcribed; it is not reported as lost.
      slot.sent.enqueue(frame);
      slot.gateway.sendAudio(frame); // a send failure reports loss synchronously and leaves the loop
    }
  }

  // ---- reconnect ----------------------------------------------------------------------

  #beginReconnect(slot: Slot): void {
    const lostStream = slot.gateway;
    slot.gateway = null;
    slot.link = "reconnecting";
    try {
      lostStream?.close();
    } catch (error: unknown) {
      this.#deps.report(error);
    }

    // Unconfirmed frames of the lost stream go back in front of the outage audio. The queue
    // bound is the replay window: what does not fit is lost.
    this.#recordLost(slot, slot.audioQueue.prepend(slot.sent.drain(), "connection_lost"));
    const provisionalStarts = [...slot.pendingStarts.values()];
    slot.pendingStarts.clear();
    if (provisionalStarts.length > 0) {
      const speechStart = Math.min(...provisionalStarts);
      const firstRetained = slot.audioQueue.rangeSeconds?.startSeconds ?? slot.captureEndSeconds;
      if (firstRetained > speechStart) {
        this.#recordLost(slot, [{ reason: "connection_lost", startSeconds: speechStart, endSeconds: firstRetained }]);
      }
    }

    const run: ReconnectRun = { lostAtMs: this.#clock.now(), attemptsMade: 0, timer: null, deadline: null, attempt: null };
    run.deadline = this.#clock.setTimeout(() => {
      run.deadline = null;
      void this.#exhaust(slot, run, "deadline");
    }, this.#policy.deadlineMs);
    slot.reconnect = run;
    this.#emit(slot, { type: "offscreen.connection-lost", attempt: 0 });
    this.#scheduleAttempt(slot, run);
  }

  #scheduleAttempt(slot: Slot, run: ReconnectRun): void {
    if (slot.reconnect !== run || !this.#isLive(slot)) return;
    const decision = nextReconnect(
      this.#policy,
      { attemptsMade: run.attemptsMade, lostAtMs: run.lostAtMs },
      this.#clock.now(),
      this.#random,
    );
    if (decision.kind === "exhausted") {
      void this.#exhaust(slot, run, decision.why);
      return;
    }
    run.timer = this.#clock.setTimeout(() => {
      run.timer = null;
      void this.#attempt(slot, run);
    }, decision.delayMs);
  }

  async #attempt(slot: Slot, run: ReconnectRun): Promise<void> {
    if (slot.reconnect !== run || !this.#isLive(slot)) return;
    run.attemptsMade += 1;
    slot.lastGeneration += 1;
    const generation = slot.lastGeneration;
    slot.generation = generation;
    const abort = new AbortController();
    run.attempt = abort;

    let connection: GatewayConnection;
    try {
      connection = await this.#openStream(slot, generation, abort.signal);
    } catch (error: unknown) {
      if (run.attempt === abort) run.attempt = null;
      if (slot.reconnect !== run || !this.#isLive(slot)) return; // stopped, exhausted or ended meanwhile
      const loss = connectionLossOf(error);
      if (loss === null || !isRetryableLoss(loss)) {
        // e.g. `unauthorized` after the credential expired: stop with the existing messaging.
        await this.#endUnexpectedly(slot, { kind: "error", failure: toFailure(error) });
        return;
      }
      this.#deps.report(error);
      this.#scheduleAttempt(slot, run);
      return;
    }
    if (run.attempt === abort) run.attempt = null;
    if (slot.reconnect !== run || !this.#isLive(slot)) {
      connection.close();
      return;
    }
    this.#cancelReconnect(slot);
    slot.gateway = connection;
    slot.link = "connected";
    this.#emit(slot, { type: "offscreen.connection-restored" });
    this.#emitLost(slot);
    this.#flushAudio(slot); // replay of the retained window, in capture order
  }

  async #exhaust(slot: Slot, run: ReconnectRun, why: "attempts" | "deadline"): Promise<void> {
    if (slot.reconnect !== run || !this.#isLive(slot)) return;
    this.#cancelReconnect(slot);
    await this.#endUnexpectedly(slot, {
      kind: "error",
      failure: {
        code: "reconnect_exhausted",
        diagnostic: `Gave up reconnecting after ${run.attemptsMade} attempt(s) (${why}).`,
      },
    });
  }

  #cancelReconnect(slot: Slot): void {
    const run = slot.reconnect;
    if (run === null) return;
    slot.reconnect = null;
    if (run.timer !== null) this.#clock.clearTimeout(run.timer);
    if (run.deadline !== null) this.#clock.clearTimeout(run.deadline);
    run.timer = null;
    run.deadline = null;
    run.attempt?.abort();
    run.attempt = null;
  }

  #recordLost(slot: Slot, gaps: readonly AudioGap[]): void {
    if (gaps.length === 0) return;
    slot.lost = mergeGaps([...slot.lost, ...gaps.map((gap) => ({ ...gap, reason: "connection_lost" as const }))]);
  }

  #emitLost(slot: Slot): void {
    const lost = slot.lost;
    slot.lost = [];
    for (const gap of lost) this.#emit(slot, { type: "offscreen.audio-gap", gap });
  }

  // ---- ending -------------------------------------------------------------------------

  async #stopSlot(slot: Slot): Promise<void> {
    slot.abort.abort();
    await slot.started; // never rejects: #run converts every failure into a response
    await this.#release(slot);
  }

  #isLive(slot: Slot): boolean {
    return this.#slot === slot && !slot.abort.signal.aborted && slot.released === null;
  }

  #release(slot: Slot): Promise<void> {
    slot.released ??= (async () => {
      this.#cancelReconnect(slot);
      if (slot.heartbeat !== null) clearInterval(slot.heartbeat);
      slot.audioQueue.clear();
      slot.sent.clear();
      slot.pendingStarts.clear();
      slot.lost = [];
      const errors: unknown[] = [];
      try {
        await slot.audio?.close();
      } catch (error: unknown) {
        errors.push(error);
      }
      try {
        slot.gateway?.close();
      } catch (error: unknown) {
        errors.push(error);
      }
      if (this.#slot === slot) this.#slot = null;
      if (errors.length > 0) {
        throw new CaptionsError("cleanup_failed", "Failed to release every capture resource.", {
          cause: new AggregateError(errors),
        });
      }
    })();
    return slot.released;
  }

  async #endUnexpectedly(slot: Slot, outcome: EndOutcome): Promise<void> {
    if (!this.#isLive(slot)) return;
    if (slot.link === "starting") {
      // Still starting: abort so #run fails, releases resources and reports through its response.
      slot.abort.abort();
      return;
    }
    this.#rememberStopped(slot.sessionId);
    if (slot.link === "reconnecting") {
      // Audio still waiting for a stream will never be transcribed: finish the document with a gap.
      this.#cancelReconnect(slot);
      const queued = slot.audioQueue.rangeSeconds;
      if (queued !== null) this.#recordLost(slot, [{ reason: "connection_lost", ...queued }]);
      this.#emitLost(slot);
    }
    let finalOutcome: EndOutcome = outcome;
    try {
      await this.#release(slot);
    } catch (error: unknown) {
      this.#deps.report(error);
      if (outcome.kind !== "error" && error instanceof CaptionsError) {
        finalOutcome = { kind: "error", failure: error.toFailure() };
      }
    }
    this.#emit(slot, { type: "offscreen.ended", outcome: finalOutcome });
  }

  /**
   * Capture-clock alignment (Task 12, C-9). Capture second 0 is the first worklet sample, so
   * `now - captureEnd` overestimates the wall-clock origin by the frame's delivery delay. The
   * smallest value is the best estimate: it is sent with the first frame and once more, if it
   * improved, after `CAPTURE_ORIGIN_REFINE_SECONDS` of audio. At most two messages per session.
   */
  #trackCaptureOrigin(slot: Slot): void {
    const estimate = this.#clock.now() - slot.captureEndSeconds * 1000;
    const origin = slot.captureOrigin;
    if (origin === null) {
      slot.captureOrigin = { best: estimate, sent: estimate, refined: false };
      this.#emit(slot, { type: "offscreen.capture-clock", captureOriginEpochMs: Math.max(0, estimate) });
      return;
    }
    if (origin.refined) return;
    origin.best = Math.min(origin.best, estimate);
    if (slot.captureEndSeconds < CAPTURE_ORIGIN_REFINE_SECONDS) return;
    origin.refined = true;
    if (origin.sent - origin.best < CAPTURE_ORIGIN_MIN_IMPROVEMENT_MS) return;
    origin.sent = origin.best;
    this.#emit(slot, { type: "offscreen.capture-clock", captureOriginEpochMs: Math.max(0, origin.best) });
  }

  #emit(slot: Slot, body: OffscreenEventBody): void {
    const envelope = {
      target: "background",
      protocolVersion: PROTOCOL_VERSION,
      sessionId: slot.sessionId,
      seq: slot.nextSeq(),
    } as const;
    switch (body.type) {
      case "offscreen.transcript":
        this.#deps.emit({ ...envelope, type: body.type, event: body.event });
        return;
      case "offscreen.heartbeat":
      case "offscreen.connection-restored":
        this.#deps.emit({ ...envelope, type: body.type });
        return;
      case "offscreen.connection-lost":
        this.#deps.emit({ ...envelope, type: body.type, attempt: body.attempt });
        return;
      case "offscreen.audio-gap":
        this.#deps.emit({ ...envelope, type: body.type, gap: body.gap });
        return;
      case "offscreen.capture-clock":
        this.#deps.emit({ ...envelope, type: body.type, captureOriginEpochMs: body.captureOriginEpochMs });
        return;
      case "offscreen.ended":
        this.#deps.emit({ ...envelope, type: body.type, outcome: body.outcome });
        return;
    }
  }

  #rememberStopped(sessionId: string): void {
    if (this.#stopped.includes(sessionId)) return;
    this.#stopped.push(sessionId);
    if (this.#stopped.length > 16) this.#stopped.shift();
  }
}

/** Merges overlapping or touching gaps. Sequence bounds survive only a merge of consecutive frames. */
export function mergeGaps(gaps: readonly AudioGap[]): AudioGap[] {
  const sorted = [...gaps]
    .filter((gap) => gap.endSeconds > gap.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds);
  const merged: AudioGap[] = [];
  for (const gap of sorted) {
    const previous = merged.at(-1);
    if (previous === undefined || gap.startSeconds > previous.endSeconds + 1e-9) {
      merged.push(gap);
      continue;
    }
    const consecutive =
      previous.lastSeq !== undefined && gap.firstSeq !== undefined && previous.lastSeq + 1 === gap.firstSeq;
    merged[merged.length - 1] = {
      reason: previous.reason,
      startSeconds: previous.startSeconds,
      endSeconds: Math.max(previous.endSeconds, gap.endSeconds),
      ...(consecutive ? { firstSeq: previous.firstSeq, lastSeq: gap.lastSeq } : {}),
    };
  }
  return merged;
}

function stoppedDuringStartup(): CaptionsError {
  return new CaptionsError("startup_failed", "Session was stopped during startup.");
}

function toFailure(error: unknown): CaptionFailure {
  if (error instanceof CaptionsError) return error.toFailure();
  return { code: "socket_failed", diagnostic: error instanceof Error ? error.message : "Unknown error" };
}

function toResponse(error: unknown): OffscreenResult {
  if (error instanceof CaptionsError) return { ok: false, failure: error.toFailure() };
  return {
    ok: false,
    failure: { code: "startup_failed", diagnostic: error instanceof Error ? error.message : "Unknown error" },
  };
}
