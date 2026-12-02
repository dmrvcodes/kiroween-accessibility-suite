/**
 * Session coordinator: the single owner of capture session state (C-1, C-2).
 *
 * Ownership model
 * - Only this class accepts Start/Stop intents and assigns session IDs.
 * - The offscreen document owns the media resources of exactly one session at a time.
 * - The side panel is a view: it renders snapshots and sends intents.
 * - Every async continuation re-checks that its session is still current before touching
 *   state, so a late reply or event from an old session is dropped.
 * - Offscreen events of the current session must carry an increasing `seq`; a duplicate or
 *   out-of-order event is reported and dropped without changing state (protocol v1).
 *
 * - Start requires a stored stream credential (Task 6). It is read before tab capture begins,
 *   passed only to the offscreen document, and never published in a snapshot or reported.
 *
 * - Gateway wake (Task 15.c, C-3): after the credential is read and before the tab-capture stream
 *   ID is requested, the optional `ensureGateway` port waits for a sleeping gateway to answer its
 *   health check. The stream ID expires within seconds, so it is never obtained before this wait.
 *   While waiting, the `requesting` state carries `waking: true`. Stop, tab close or a failure
 *   aborts the wait through the session's `AbortController`; a wait that ends without an answer
 *   fails with `socket_failed`. Nothing retries without a new Start.
 *
 * - Media time mapping (Task 12, C-9): when capture is streaming, the optional
 *   `MediaObserverPort` attaches the demo-page observer. Its validated reports and the offscreen
 *   capture-clock origin build the session's `MediaTimeline`; the panel view annotates every
 *   finalized caption with its mapping, and `navigateToBlock` seeks the video only for a mapped
 *   caption of the live session. The observer is detached when cleanup begins.
 *
 * Browser APIs are reached only through `CoordinatorPorts`, which keeps this class testable.
 */
import type { NavigationOutcome, OffscreenEvent, OffscreenResult, SessionSnapshot } from "../protocol/runtime-messages";
import type { MediaUnavailableReason, SeekFailure } from "../protocol/media-messages";
import {
  annotateTranscriptView,
  mediaView,
  NEW_MEDIA_SESSION,
  reduceMediaSession,
  type MediaInput,
  type MediaSessionState,
} from "../media/media-session";
import { mapCaptureRange, type MediaStateReport, type MediaTimeline } from "../media/time-mapping";
import type { GatewayWaitResult } from "../access/gateway-wake";
import { acceptSequence, INITIAL_SEQUENCE, type SequenceState } from "@accessibility/core/speech-protocol";
import {
  captionBlockId,
  discardProvisional,
  EMPTY_TRANSCRIPT_VIEW,
  newTranscript,
  reduceTranscript,
  toTranscriptView,
  type TranscriptInput,
  type TranscriptState,
  type TranscriptView,
} from "../transcript/transcript-reducer";
import {
  CaptionsError,
  INITIAL_SESSION_STATE,
  isSessionActive,
  reduceSession,
  type CaptionFailure,
  type SessionEvent,
  type SessionState,
  type TerminalReason,
} from "./session-state";

export interface OffscreenStartRequest {
  readonly sessionId: string;
  readonly streamId: string;
  readonly gatewayUrl: string;
  readonly credential: string;
}

export interface CoordinatorPorts {
  /** Requires the extension to have been invoked on `tabId`. Throws `CaptionsError`. */
  getStreamId(tabId: number): Promise<string>;
  /** Creates the offscreen document if needed and starts capture. Resolves after the gateway is ready. */
  startOffscreen(request: OffscreenStartRequest): Promise<OffscreenResult>;
  /** Releases every offscreen resource for the session and closes the document. Idempotent. */
  stopOffscreen(sessionId: string): Promise<void>;
  publish(snapshot: SessionSnapshot): void;
  newSessionId(): string;
  /** The stored short-lived stream credential, or null when the user must enter the access code. */
  getCredential(): Promise<string | null>;
  /** The gateway refused the credential; discard it so the user is asked for the code again. */
  credentialRejected(): Promise<void>;
  /** Local diagnostics only. Must not log audio, credentials or transcript text. */
  report(error: unknown): void;
  /**
   * Waits until the gateway answers its health check (Task 15.c); calls `onWaking` when the first
   * check fails and returns `aborted` at once when `signal` aborts. Absent: Start does not wait.
   */
  ensureGateway?: ((onWaking: () => void, signal: AbortSignal) => Promise<GatewayWaitResult>) | undefined;
}

/** Injectable clock keeps cleanup-timeout behavior deterministic in lifecycle tests. */
export interface CoordinatorClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Receives the session's transcript for local persistence (Task 11, `TranscriptArchive`).
 * Calls are synchronous notifications; the sink owns its own async work and error reporting,
 * so persistence can never block or fail capture.
 */
export interface TranscriptSink {
  sessionStarted(sessionId: string, tabId: number): void;
  /** After every applied transcript change, including provisional-only changes. */
  transcriptChanged(state: TranscriptState): void;
  /** When Stop or a failure begins cleanup; the transcript no longer changes after this. */
  sessionEnded(sessionId: string, state: TranscriptState | null): void;
  /** The session's media timeline changed, so finalized captions may map differently (Task 12). */
  mediaChanged?(sessionId: string, timeline: MediaTimeline | null): void;
}

export type SeekResult = { readonly ok: true; readonly mediaSeconds: number } | { readonly ok: false; readonly reason: SeekFailure | "no_response" };

/**
 * The demo-page media observer (Task 12). `attach` injects and starts it only when the tab is the
 * controlled demo page; reports come back through `handleMediaEvent`/`handleMediaDetached`.
 */
export interface MediaObserverPort {
  attach(sessionId: string, tabId: number): void;
  /** Idempotent. Ends observation; any pending seek resolves with `no_response`. */
  detach(sessionId: string): void;
  /** Sets the video's `currentTime` only; never starts or pauses playback. */
  seek(sessionId: string, mediaSeconds: number): Promise<SeekResult>;
}

export interface SessionCoordinatorOptions {
  readonly clock?: CoordinatorClock;
  /** A hung browser cleanup must not leave the lifecycle indefinitely invisible. */
  readonly cleanupTimeoutMs?: number;
  readonly sink?: TranscriptSink;
  readonly media?: MediaObserverPort;
}

const SYSTEM_CLOCK: CoordinatorClock = {
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

/** The measured two-second Stop target is verified separately in Task 14. */
export const DEFAULT_CLEANUP_TIMEOUT_MS = 2_000;

export class SessionCoordinator {
  readonly #ports: CoordinatorPorts;
  readonly #gatewayUrl: string;
  #state: SessionState = INITIAL_SESSION_STATE;
  /** Full transcript of the current (or last) session; null before the first Start. */
  #transcript: TranscriptState | null = null;
  /** Bounded panel view of `#transcript`, recomputed only when the transcript changes. */
  #transcriptView: TranscriptView = EMPTY_TRANSCRIPT_VIEW;
  /** Media observation of the current (or last) session. */
  #media: MediaSessionState = NEW_MEDIA_SESSION;
  /** Sequence state of the current session's offscreen events. Reset on every Start. */
  #offscreenSequence: SequenceState = INITIAL_SEQUENCE;
  /** In-flight cleanup of the current session; shared by repeated Stop calls. */
  #cleanup: { readonly sessionId: string; readonly done: Promise<void>; readonly timeout: unknown } | null = null;
  /** In-flight release of an orphaned offscreen session; Start waits for it. */
  #orphanRelease: Promise<void> = Promise.resolve();
  /** The current session's gateway wait (Task 15.c); cleanup aborts it. */
  #gatewayWait: { readonly sessionId: string; readonly abort: AbortController } | null = null;

  readonly #clock: CoordinatorClock;
  readonly #cleanupTimeoutMs: number;
  readonly #sink: TranscriptSink | null;
  readonly #mediaPort: MediaObserverPort | null;

  constructor(ports: CoordinatorPorts, gatewayUrl: string, options: SessionCoordinatorOptions = {}) {
    this.#ports = ports;
    this.#gatewayUrl = gatewayUrl;
    this.#clock = options.clock ?? SYSTEM_CLOCK;
    this.#cleanupTimeoutMs = options.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS;
    this.#sink = options.sink ?? null;
    this.#mediaPort = options.media ?? null;
  }

  getSnapshot(): SessionSnapshot {
    return { state: this.#state, transcript: this.#transcriptView, media: mediaView(this.#media) };
  }

  /** The complete transcript (finalized captions, gaps, provisional text) for export and storage. */
  getTranscript(): TranscriptState | null {
    return this.#transcript;
  }

  /** Start intent. Ignored unless stopped, so nothing restarts or reconnects implicitly (C-1). */
  async start(tabId: number): Promise<void> {
    if (this.#state.phase !== "stopped") return;

    const sessionId = this.#ports.newSessionId();
    this.#transcript = newTranscript(sessionId);
    this.#media = NEW_MEDIA_SESSION;
    this.#refreshView();
    this.#offscreenSequence = INITIAL_SEQUENCE;
    this.#notify((sink) => sink.sessionStarted(sessionId, tabId));
    this.#dispatch({ type: "start_requested", sessionId, tabId });

    try {
      await this.#orphanRelease;
      const credential = await this.#ports.getCredential();
      if (!this.#is(sessionId, "requesting")) return;
      if (credential === null) {
        await this.#beginFailure(sessionId, {
          code: "credential_required",
          diagnostic: "No valid stream credential is stored.",
        });
        return;
      }
      // Before the stream ID, which expires within seconds of being issued.
      const gateway = await this.#waitForGateway(sessionId);
      if (!this.#is(sessionId, "requesting")) return; // Stop aborted the wait; its cleanup owns the session
      if (!gateway.ok) {
        await this.#beginFailure(sessionId, {
          code: "socket_failed",
          diagnostic:
            gateway.reason === "unreachable"
              ? "The caption service did not answer its health check within the wake budget."
              : "The caption service wait was aborted.",
        });
        return;
      }
      const streamId = await this.#ports.getStreamId(tabId);
      if (!this.#is(sessionId, "requesting")) return; // stopped meanwhile; the unused ID expires
      this.#dispatch({ type: "stream_id_obtained", sessionId });

      const response = await this.#ports.startOffscreen({ sessionId, streamId, gatewayUrl: this.#gatewayUrl, credential });
      // If Stop arrived meanwhile, its cleanup already stopped this session in the offscreen document.
      if (!this.#is(sessionId, "connecting")) return;

      if (!response.ok) {
        await this.#beginFailure(sessionId, response.failure);
        return;
      }
      this.#dispatch({ type: "streaming_started", sessionId });
      this.#attachMedia(sessionId, tabId);
    } catch (error: unknown) {
      this.#ports.report(error);
      if (!this.#isStarting(sessionId)) return;
      await this.#beginFailure(sessionId, toFailure(error, "startup_failed"));
    }
  }

  /**
   * Stop intent. Idempotent: repeated calls, and calls for a stale or unknown session, are safe.
   * Resolves once cleanup for that session has finished, or immediately when nothing is active.
   */
  stop(sessionId: string, reason: TerminalReason = { kind: "user_stop" }): Promise<void> {
    return this.#beginStop(sessionId, reason);
  }

  handleTabRemoved(tabId: number): Promise<void> {
    const state = this.#state;
    if (!isSessionActive(state) || state.tabId !== tabId) return Promise.resolve();
    return this.#beginStop(state.sessionId, { kind: "tab_closed" });
  }

  /**
   * The offscreen document lost the gateway stream and is running the bounded reconnect policy
   * (Task 10; the offscreen document owns timers, replay and gaps). Provisional text of the lost
   * stream is dropped because it can never be finalized; finals and gaps are kept.
   */
  handleConnectionInterrupted(sessionId: string): void {
    const state = this.#state;
    if (state.phase !== "streaming" || state.sessionId !== sessionId) return;
    if (this.#transcript !== null) {
      const next = discardProvisional(this.#transcript);
      if (next !== this.#transcript) {
        this.#transcript = next;
        this.#refreshView();
      }
    }
    this.#dispatch({ type: "connection_lost", sessionId });
  }

  /** Records that the active offscreen transport has reconnected. */
  handleConnectionRestored(sessionId: string): void {
    this.#dispatch({ type: "reconnected", sessionId });
  }

  async handleOffscreenEvent(event: OffscreenEvent): Promise<void> {
    const state = this.#state;
    if (!isSessionActive(state) || state.sessionId !== event.sessionId) {
      // A live offscreen session unknown to the coordinator (e.g. after a service-worker restart)
      // must not keep capturing. Events for a session that is being cleaned up are just stale.
      if (state.phase === "stopped" && this.#cleanup === null && event.type !== "offscreen.ended") {
        this.#releaseOrphan(event.sessionId);
      }
      return;
    }

    const verdict = acceptSequence(this.#offscreenSequence, event.seq);
    if (!verdict.accepted) {
      this.#ports.report(
        new Error(`Rejected ${verdict.rejection} offscreen event ${event.type} (seq ${event.seq}).`),
      );
      return;
    }
    this.#offscreenSequence = verdict.state;

    switch (event.type) {
      case "offscreen.heartbeat":
        return;
      case "offscreen.capture-clock":
        this.#applyMedia(event.sessionId, { type: "capture-origin", captureOriginEpochMs: event.captureOriginEpochMs });
        return;
      case "offscreen.connection-lost":
        this.handleConnectionInterrupted(event.sessionId);
        return;
      case "offscreen.connection-restored":
        this.handleConnectionRestored(event.sessionId);
        return;
      case "offscreen.audio-gap":
        // Dropped audio becomes an explicit transcript gap (C-5, C-7), also while reconnecting.
        if (state.phase !== "connecting" && state.phase !== "streaming" && state.phase !== "reconnecting") return;
        this.#applyTranscript({
          type: "gap",
          sessionId: event.sessionId,
          range: { startSeconds: event.gap.startSeconds, endSeconds: event.gap.endSeconds },
          reason: event.gap.reason,
        });
        return;
      case "offscreen.transcript":
        if (state.phase !== "connecting" && state.phase !== "streaming") return;
        this.#applyTranscript(event.event);
        return;
      case "offscreen.ended": {
        if (event.outcome.kind === "capture_ended") {
          await this.#beginStop(event.sessionId, { kind: "capture_ended" });
        } else {
          await this.#beginFailure(event.sessionId, event.outcome.failure);
        }
        return;
      }
    }
  }

  // ---- media time mapping (Task 12) ---------------------------------------------------------

  /** A validated, ordered report from the demo-page observer of `sessionId`. */
  handleMediaEvent(
    sessionId: string,
    event:
      | { readonly type: "media.state"; readonly seq: number; readonly state: MediaStateReport }
      | { readonly type: "media.unavailable"; readonly seq: number; readonly reason: MediaUnavailableReason },
  ): void {
    this.#applyMedia(
      sessionId,
      event.type === "media.state"
        ? { type: "state", seq: event.seq, state: event.state }
        : { type: "unavailable", seq: event.seq, reason: event.reason },
    );
  }

  /** The observer's page went away (navigation, tab close) at `wallClockMs`. */
  handleMediaDetached(sessionId: string, wallClockMs: number): void {
    this.#applyMedia(sessionId, { type: "detached", wallClockMs });
  }

  /**
   * Source navigation (C-9, C-13): seeks the demo video to the mapped start of a finalized caption
   * of the live session. The mapping is recomputed here from the coordinator's own timeline, so a
   * stale or forged panel request cannot move the video to an unmapped time.
   */
  async navigateToBlock(sessionId: string, blockId: string): Promise<NavigationOutcome> {
    const state = this.#state;
    const live =
      (state.phase === "streaming" || state.phase === "reconnecting") && state.sessionId === sessionId;
    if (!live || this.#mediaPort === null || this.#media.status !== "observing") {
      return { kind: "failed", reason: "not_observing" };
    }
    const segment = this.#transcript?.finals.find((final) => captionBlockId(sessionId, final.segmentId) === blockId);
    if (segment === undefined) return { kind: "failed", reason: "unknown_block" };
    const mapping = mapCaptureRange(this.#media.timeline, segment.range);
    if (mapping.status !== "mapped") return { kind: "failed", reason: "unmapped" };
    const result = await this.#mediaPort.seek(sessionId, mapping.startSeconds);
    return result.ok ? { kind: "moved", mediaSeconds: result.mediaSeconds } : { kind: "failed", reason: result.reason };
  }

  #attachMedia(sessionId: string, tabId: number): void {
    if (this.#mediaPort === null) return;
    try {
      this.#mediaPort.attach(sessionId, tabId);
    } catch (error: unknown) {
      // Media navigation is optional; captions continue without it.
      this.#ports.report(error);
    }
  }

  #detachMedia(sessionId: string): void {
    if (this.#mediaPort === null) return;
    try {
      this.#mediaPort.detach(sessionId);
    } catch (error: unknown) {
      this.#ports.report(error);
    }
  }

  #applyMedia(sessionId: string, input: MediaInput): void {
    const state = this.#state;
    if (!isSessionActive(state) || state.sessionId !== sessionId) return;
    const reduction = reduceMediaSession(this.#media, input);
    if (!reduction.changed) {
      if (reduction.rejection !== undefined) {
        this.#ports.report(new Error(`Rejected ${reduction.rejection} media report.`));
      }
      return;
    }
    const timelineChanged = reduction.state.timeline !== this.#media.timeline;
    const statusChanged = reduction.state.status !== this.#media.status;
    this.#media = reduction.state;
    if (!timelineChanged && !statusChanged) return;
    this.#refreshView();
    if (timelineChanged) {
      const timeline = reduction.state.timeline;
      this.#notify((sink) => sink.mediaChanged?.(sessionId, timeline));
    }
    this.#publish();
  }

  // ---- internals ------------------------------------------------------------------------

  #refreshView(): void {
    this.#transcriptView = annotateTranscriptView(toTranscriptView(this.#transcript), this.#media);
  }

  #applyTranscript(input: TranscriptInput): void {
    if (this.#transcript === null) return;
    const { state, outcome } = reduceTranscript(this.#transcript, input);
    this.#transcript = state;
    if (outcome.kind === "conflict") {
      // Segment ID and count only: transcript text never reaches diagnostics.
      this.#ports.report(
        new Error(
          `Ignored a conflicting transcript event for closed segment ${outcome.segmentId} (${state.conflicts} so far).`,
        ),
      );
      return;
    }
    if (outcome.kind !== "applied") return;
    this.#refreshView();
    this.#notify((sink) => sink.transcriptChanged(state));
    this.#publish();
  }

  #notify(call: (sink: TranscriptSink) => void): void {
    if (this.#sink === null) return;
    try {
      call(this.#sink);
    } catch (error: unknown) {
      // Persistence must never break capture.
      this.#ports.report(error);
    }
  }

  #beginStop(sessionId: string, reason: TerminalReason): Promise<void> {
    if (this.#dispatch({ type: "stop_requested", sessionId, reason })) {
      return this.#startCleanup(sessionId);
    }
    // Already stopping this session: share the in-flight cleanup. Otherwise there is nothing to do.
    if (this.#cleanup !== null && this.#cleanup.sessionId === sessionId) return this.#cleanup.done;
    return Promise.resolve();
  }

  /**
   * Enters a visible failed state before cleanup. The state stays failed if browser cleanup
   * hangs, which prevents a new capture from being started over a potentially live old one.
   */
  #beginFailure(sessionId: string, failure: CaptionFailure): Promise<void> {
    if (this.#dispatch({ type: "failure_detected", sessionId, failure })) {
      if (failure.code === "unauthorized") {
        this.#ports.credentialRejected().catch((error: unknown) => this.#ports.report(error));
      }
      return this.#startCleanup(sessionId);
    }
    if (this.#cleanup !== null && this.#cleanup.sessionId === sessionId) return this.#cleanup.done;
    return Promise.resolve();
  }

  /** Task 15.c: resolves `ok` at once without an `ensureGateway` port. */
  async #waitForGateway(sessionId: string): Promise<GatewayWaitResult> {
    if (this.#ports.ensureGateway === undefined) return { ok: true };
    const abort = new AbortController();
    this.#gatewayWait = { sessionId, abort };
    try {
      // Called through the ports object so a class-based port keeps its `this`.
      return await this.#ports.ensureGateway(() => {
        this.#dispatch({ type: "gateway_waking", sessionId });
      }, abort.signal);
    } finally {
      if (this.#gatewayWait?.abort === abort) this.#gatewayWait = null;
    }
  }

  #startCleanup(sessionId: string): Promise<void> {
    // A Start still waiting for the gateway must not go on to request a stream ID.
    if (this.#gatewayWait?.sessionId === sessionId) {
      this.#gatewayWait.abort.abort();
      this.#gatewayWait = null;
    }
    // Stop, failure and reconnect exhaustion all pass here: flush the finalized transcript now.
    const transcript = this.#transcript?.sessionId === sessionId ? this.#transcript : null;
    this.#detachMedia(sessionId);
    this.#notify((sink) => sink.sessionEnded(sessionId, transcript));
    const done = this.#runCleanup(sessionId);
    const timeout = this.#clock.setTimeout(() => {
      if (this.#cleanup?.sessionId !== sessionId) return;
      this.#dispatch({
        type: "cleanup_timed_out",
        sessionId,
        failure: {
          code: "cleanup_failed",
          diagnostic: "Captions could not confirm that capture resources were released in time.",
        },
      });
    }, this.#cleanupTimeoutMs);
    this.#cleanup = { sessionId, done, timeout };
    return done;
  }

  async #runCleanup(sessionId: string): Promise<void> {
    let cleanupFailure: CaptionFailure | null = null;
    try {
      await this.#ports.stopOffscreen(sessionId);
    } catch (error: unknown) {
      this.#ports.report(error);
      cleanupFailure = toFailure(error, "cleanup_failed");
    }
    if (this.#cleanup?.sessionId === sessionId) {
      this.#clock.clearTimeout(this.#cleanup.timeout);
      this.#cleanup = null;
    }
    this.#dispatch({ type: "cleanup_completed", sessionId, cleanupFailure });
  }

  #releaseOrphan(sessionId: string): void {
    this.#orphanRelease = this.#orphanRelease.then(async () => {
      try {
        await this.#ports.stopOffscreen(sessionId);
      } catch (error: unknown) {
        this.#ports.report(error);
      }
    });
  }

  #dispatch(event: SessionEvent): boolean {
    const next = reduceSession(this.#state, event);
    if (next === this.#state) return false;
    this.#state = next;
    this.#publish();
    return true;
  }

  #publish(): void {
    this.#ports.publish(this.getSnapshot());
  }

  #is(sessionId: string, phase: "requesting" | "connecting"): boolean {
    const state = this.#state;
    return isSessionActive(state) && state.phase === phase && state.sessionId === sessionId;
  }

  #isStarting(sessionId: string): boolean {
    return this.#is(sessionId, "requesting") || this.#is(sessionId, "connecting");
  }
}

function toFailure(error: unknown, fallback: CaptionFailure["code"]): CaptionFailure {
  if (error instanceof CaptionsError) return error.toFailure();
  return { code: fallback, diagnostic: error instanceof Error ? error.message : "Unknown error" };
}
