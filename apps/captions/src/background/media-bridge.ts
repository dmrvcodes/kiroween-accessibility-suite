/**
 * Service-worker side of the demo-page media observer (Task 12, C-9). Implements the
 * coordinator's `MediaObserverPort`.
 *
 * Permissions (least privilege): no host permission and no manifest content script. When a
 * session starts streaming on a tab whose URL is a controlled demo origin, the observer is
 * injected with `scripting.executeScript` under the activeTab grant that the toolbar click
 * already gave for that tab. Any other page is never touched.
 *
 * - One observer port per session. A port is accepted only from this extension's content script
 *   in the session's tab on a demo origin; anything else is disconnected.
 * - Inbound messages are validated (`mediaEventSchema`) and must name the current session.
 * - `seek` sends one request and waits at most `SEEK_TIMEOUT_MS` for its result.
 * - `detach` sends `media.release`, disconnects and settles pending seeks with `no_response`.
 *   A port disconnect from the page (navigation, tab close) is reported as a detach.
 */
import { parseMessage, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import { isDemoMediaUrl } from "../media/demo-origin";
import { mediaEventSchema, type MediaCommand, type MediaEvent } from "../protocol/media-messages";
import type { CoordinatorClock, MediaObserverPort, SeekResult } from "../session/session-coordinator";

export const SEEK_TIMEOUT_MS = 2_000;

/** The part of `runtime.Port` the bridge uses. */
export interface MediaPortLike {
  postMessage(message: MediaCommand): void;
  disconnect(): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
}

export interface MediaBridgeListener {
  handleMediaEvent(sessionId: string, event: Extract<MediaEvent, { type: "media.state" | "media.unavailable" }>): void;
  handleMediaDetached(sessionId: string, wallClockMs: number): void;
}

export interface MediaBridgeDeps {
  readonly describeTab: (tabId: number) => Promise<{ readonly url?: string | undefined }>;
  /** Injects the observer content script into the tab. */
  readonly inject: (tabId: number) => Promise<void>;
  readonly now: () => number;
  readonly timers: CoordinatorClock;
  /** Local diagnostics only: codes, never media URLs or transcript text. */
  readonly report: (error: unknown) => void;
}

interface PendingSeek {
  readonly resolve: (result: SeekResult) => void;
  readonly timer: unknown;
}

interface BridgeSession {
  readonly sessionId: string;
  readonly tabId: number;
  port: MediaPortLike | null;
  readonly pending: Map<number, PendingSeek>;
  nextRequestId: number;
}

export class MediaBridge implements MediaObserverPort {
  readonly #deps: MediaBridgeDeps;
  #listener: MediaBridgeListener | null = null;
  #session: BridgeSession | null = null;

  constructor(deps: MediaBridgeDeps) {
    this.#deps = deps;
  }

  /** The coordinator is created after the bridge; reports are dropped until it is bound. */
  bind(listener: MediaBridgeListener): void {
    this.#listener = listener;
  }

  attach(sessionId: string, tabId: number): void {
    if (this.#session !== null) this.detach(this.#session.sessionId);
    const session: BridgeSession = { sessionId, tabId, port: null, pending: new Map(), nextRequestId: 0 };
    this.#session = session;
    void this.#inject(session);
  }

  detach(sessionId: string): void {
    const session = this.#session;
    if (session === null || session.sessionId !== sessionId) return;
    this.#session = null;
    const port = session.port;
    session.port = null;
    if (port !== null) {
      try {
        port.postMessage({ type: "media.release", protocolVersion: PROTOCOL_VERSION, sessionId });
        port.disconnect();
      } catch (error: unknown) {
        // The page already went away; nothing is left to release.
        this.#deps.report(error);
      }
    }
    this.#settleAll(session, { ok: false, reason: "no_response" });
  }

  seek(sessionId: string, mediaSeconds: number): Promise<SeekResult> {
    const session = this.#session;
    if (session === null || session.sessionId !== sessionId || session.port === null) {
      return Promise.resolve({ ok: false, reason: "no_response" });
    }
    const port = session.port;
    const requestId = session.nextRequestId;
    session.nextRequestId += 1;
    return new Promise<SeekResult>((resolve) => {
      const timer = this.#deps.timers.setTimeout(() => {
        if (session.pending.delete(requestId)) resolve({ ok: false, reason: "no_response" });
      }, SEEK_TIMEOUT_MS);
      session.pending.set(requestId, { resolve, timer });
      try {
        port.postMessage({ type: "media.seek", protocolVersion: PROTOCOL_VERSION, sessionId, requestId, mediaSeconds });
      } catch (error: unknown) {
        this.#deps.report(error);
        this.#settle(session, requestId, { ok: false, reason: "no_response" });
      }
    });
  }

  /**
   * A port named `MEDIA_PORT_NAME` connected. Returns false (and disconnects it) unless it comes
   * from the current session's tab on a demo origin and no observer is connected yet.
   */
  acceptPort(port: MediaPortLike, sender: { readonly tabId: number | undefined; readonly url: string | undefined }): boolean {
    const session = this.#session;
    if (session === null || session.port !== null || sender.tabId !== session.tabId || !isDemoMediaUrl(sender.url)) {
      port.disconnect();
      return false;
    }
    session.port = port;
    port.onMessage.addListener((raw) => this.#receive(session, raw));
    port.onDisconnect.addListener(() => {
      if (session.port !== port) return;
      session.port = null;
      this.#settleAll(session, { ok: false, reason: "no_response" });
      if (this.#session === session) this.#listener?.handleMediaDetached(session.sessionId, this.#deps.now());
    });
    port.postMessage({ type: "media.observe", protocolVersion: PROTOCOL_VERSION, sessionId: session.sessionId });
    return true;
  }

  async #inject(session: BridgeSession): Promise<void> {
    try {
      const tab = await this.#deps.describeTab(session.tabId);
      if (this.#session !== session || !isDemoMediaUrl(tab.url)) return; // not the demo page: no media observation
      await this.#deps.inject(session.tabId);
    } catch (error: unknown) {
      // Captions continue without media navigation; the panel shows no navigation controls.
      this.#deps.report(error);
    }
  }

  #receive(session: BridgeSession, raw: unknown): void {
    const parsed = parseMessage(mediaEventSchema, raw);
    if (!parsed.ok) {
      this.#deps.report(new Error(`Rejected media observer message (${parsed.rejection}: ${parsed.detail}).`));
      return;
    }
    const event = parsed.value;
    if (event.sessionId !== session.sessionId || this.#session !== session) return;
    if (event.type === "media.seek-result") {
      this.#settle(
        session,
        event.requestId,
        event.outcome.ok ? { ok: true, mediaSeconds: event.outcome.mediaSeconds } : { ok: false, reason: event.outcome.reason },
      );
      return;
    }
    this.#listener?.handleMediaEvent(session.sessionId, event);
  }

  #settle(session: BridgeSession, requestId: number, result: SeekResult): void {
    const pending = session.pending.get(requestId);
    if (pending === undefined) return;
    session.pending.delete(requestId);
    this.#deps.timers.clearTimeout(pending.timer);
    pending.resolve(result);
  }

  #settleAll(session: BridgeSession, result: SeekResult): void {
    for (const requestId of [...session.pending.keys()]) this.#settle(session, requestId, result);
  }
}
