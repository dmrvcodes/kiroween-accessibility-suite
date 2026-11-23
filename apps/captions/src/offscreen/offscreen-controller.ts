/**
 * Owns the one active capture session inside the offscreen document (C-1, C-2).
 *
 * Resource order on release: queued PCM, AudioWorklet/audio graph, tracks and AudioContext first, then the
 * socket, so no audio is sent after capture stops. Release is idempotent.
 *
 * A Stop that races with Start aborts the pending gateway connection, waits for the start
 * attempt to settle and resolves only after everything the attempt opened is released.
 */
import { createSequenceCounter, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import { BoundedAudioQueue, type AudioQueueLimits } from "../audio/bounded-audio-queue";
import type { OffscreenEvent, OffscreenEventBody, OffscreenResult } from "../protocol/runtime-messages";
import { CaptionsError, type CaptionFailure } from "../session/session-state";
import type { GatewayConnection, GatewayConnectionOptions } from "./gateway-connection";
import type { TabAudio, TabAudioHandlers } from "./tab-audio";

export type GatewayOpenOptions = Pick<
  GatewayConnectionOptions,
  "url" | "sessionId" | "credential" | "format" | "signal" | "onTranscript" | "onClosed"
>;

export interface OffscreenControllerDeps {
  openTabAudio(streamId: string, handlers: TabAudioHandlers): Promise<TabAudio>;
  openGateway(options: GatewayOpenOptions): Promise<GatewayConnection>;
  /** Sends an event to the service worker. Events of one session carry `seq` 0, 1, 2, ... */
  emit(event: OffscreenEvent): void;
  report(error: unknown): void;
  readonly heartbeatMs: number;
  readonly audioQueueLimits: AudioQueueLimits;
}

export interface OffscreenStartCommand {
  readonly sessionId: string;
  readonly streamId: string;
  readonly gatewayUrl: string;
  /** Short-lived stream credential; passed to the gateway only, never emitted or reported. */
  readonly credential: string;
}

type EndOutcome = { readonly kind: "capture_ended" } | { readonly kind: "error"; readonly failure: CaptionFailure };

interface Slot {
  readonly sessionId: string;
  readonly abort: AbortController;
  audio: TabAudio | null;
  gateway: GatewayConnection | null;
  heartbeat: ReturnType<typeof setInterval> | null;
  released: Promise<void> | null;
  started: Promise<unknown>;
  /** Sequence numbers for this session's events to the service worker. */
  readonly nextSeq: () => number;
  readonly audioQueue: BoundedAudioQueue;
}

export class OffscreenController {
  readonly #deps: OffscreenControllerDeps;
  #slot: Slot | null = null;
  /** Session IDs whose stop arrived; a later start for them is refused. Bounded to recent IDs. */
  readonly #stopped: string[] = [];

  constructor(deps: OffscreenControllerDeps) {
    this.#deps = deps;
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
      abort: new AbortController(),
      audio: null,
      gateway: null,
      heartbeat: null,
      released: null,
      started: Promise.resolve(),
      nextSeq: createSequenceCounter(),
      audioQueue: new BoundedAudioQueue(this.#deps.audioQueueLimits),
    };
    this.#slot = slot;
    const attempt = this.#run(slot, command);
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

  // ---- internals ----------------------------------------------------------------------

  async #run(slot: Slot, command: OffscreenStartCommand): Promise<OffscreenResult> {
    const { sessionId } = slot;
    try {
      const audio = await this.#deps.openTabAudio(command.streamId, {
        onFrame: (frame) => {
          if (!this.#isLive(slot)) return;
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

      const gateway = await this.#deps.openGateway({
        url: command.gatewayUrl,
        sessionId,
        credential: command.credential,
        format: audio.format,
        signal: slot.abort.signal,
        onTranscript: (event) => {
          if (this.#isLive(slot)) this.#emit(slot, { type: "offscreen.transcript", event });
        },
        onClosed: (error) => {
          void this.#endUnexpectedly(slot, { kind: "error", failure: error.toFailure() });
        },
      });
      if (!this.#isLive(slot)) {
        gateway.close();
        throw stoppedDuringStartup();
      }
      slot.gateway = gateway;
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

  async #stopSlot(slot: Slot): Promise<void> {
    slot.abort.abort();
    await slot.started; // never rejects: #run converts every failure into a response
    await this.#release(slot);
  }

  #isLive(slot: Slot): boolean {
    return this.#slot === slot && !slot.abort.signal.aborted && slot.released === null;
  }

  #flushAudio(slot: Slot): void {
    if (slot.gateway === null) return;
    for (const frame of slot.audioQueue.drain()) slot.gateway.sendAudio(frame);
  }

  #release(slot: Slot): Promise<void> {
    slot.released ??= (async () => {
      if (slot.heartbeat !== null) clearInterval(slot.heartbeat);
      slot.audioQueue.clear();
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
    if (slot.gateway === null) {
      // Still starting: abort so #run fails, releases resources and reports through its response.
      slot.abort.abort();
      return;
    }
    this.#rememberStopped(slot.sessionId);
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
        this.#deps.emit({ ...envelope, type: body.type });
        return;
      case "offscreen.audio-gap":
        this.#deps.emit({ ...envelope, type: body.type, gap: body.gap });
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

function stoppedDuringStartup(): CaptionsError {
  return new CaptionsError("startup_failed", "Session was stopped during startup.");
}

function toResponse(error: unknown): OffscreenResult {
  if (error instanceof CaptionsError) return { ok: false, failure: error.toFailure() };
  return {
    ok: false,
    failure: { code: "startup_failed", diagnostic: error instanceof Error ? error.message : "Unknown error" },
  };
}
