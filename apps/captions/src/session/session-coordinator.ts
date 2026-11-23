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
 * Browser APIs are reached only through `CoordinatorPorts`, which keeps this class testable.
 */
import type { OffscreenEvent, OffscreenResult, SessionSnapshot } from "../protocol/runtime-messages";
import { acceptSequence, INITIAL_SEQUENCE, type SequenceState } from "@accessibility/core/speech-protocol";
import { EMPTY_TRANSCRIPT, newTranscript, reduceTranscript, type LiveTranscript } from "../transcript/live-transcript";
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
}

/** Injectable clock keeps cleanup-timeout behavior deterministic in lifecycle tests. */
export interface CoordinatorClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SessionCoordinatorOptions {
  readonly clock?: CoordinatorClock;
  /** A hung browser cleanup must not leave the lifecycle indefinitely invisible. */
  readonly cleanupTimeoutMs?: number;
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
  #transcript: LiveTranscript = EMPTY_TRANSCRIPT;
  /** Sequence state of the current session's offscreen events. Reset on every Start. */
  #offscreenSequence: SequenceState = INITIAL_SEQUENCE;
  /** In-flight cleanup of the current session; shared by repeated Stop calls. */
  #cleanup: { readonly sessionId: string; readonly done: Promise<void>; readonly timeout: unknown } | null = null;
  /** In-flight release of an orphaned offscreen session; Start waits for it. */
  #orphanRelease: Promise<void> = Promise.resolve();

  readonly #clock: CoordinatorClock;
  readonly #cleanupTimeoutMs: number;

  constructor(ports: CoordinatorPorts, gatewayUrl: string, options: SessionCoordinatorOptions = {}) {
    this.#ports = ports;
    this.#gatewayUrl = gatewayUrl;
    this.#clock = options.clock ?? SYSTEM_CLOCK;
    this.#cleanupTimeoutMs = options.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS;
  }

  getSnapshot(): SessionSnapshot {
    return { state: this.#state, transcript: this.#transcript };
  }

  /** Start intent. Ignored unless stopped, so nothing restarts or reconnects implicitly (C-1). */
  async start(tabId: number): Promise<void> {
    if (this.#state.phase !== "stopped") return;

    const sessionId = this.#ports.newSessionId();
    this.#transcript = newTranscript(sessionId);
    this.#offscreenSequence = INITIAL_SEQUENCE;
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
   * Task 10 will call this after it has started a bounded reconnect attempt. This task owns the
   * state transition only; it deliberately does not schedule retries or replay audio.
   */
  handleConnectionInterrupted(sessionId: string): void {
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
      case "offscreen.audio-gap":
        // Task 4 preserves the loss boundary as a validated event. Task 10 turns it into a
        // visible transcript gap; until then record timing-only diagnostics, never audio.
        this.#ports.report(
          new Error(
            `Audio queue overflowed from ${event.gap.startSeconds.toFixed(3)}s to ${event.gap.endSeconds.toFixed(3)}s.`,
          ),
        );
        return;
      case "offscreen.transcript": {
        if (state.phase !== "connecting" && state.phase !== "streaming") return;
        const next = reduceTranscript(this.#transcript, event.event);
        if (next !== this.#transcript) {
          this.#transcript = next;
          this.#publish();
        }
        return;
      }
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

  // ---- internals ------------------------------------------------------------------------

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

  #startCleanup(sessionId: string): Promise<void> {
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
