/**
 * Content-script side of the media protocol (Task 12, C-9). Injected only into the controlled
 * demo page; it connects one port to the service worker and waits for `media.observe`.
 *
 * - Observes exactly one `[data-captions-demo-media]` element and reports every state change
 *   with a per-session `seq`. With none or several such elements it reports `media.unavailable`.
 * - `media.seek` sets `currentTime` only (never play or pause) and answers with the result.
 * - `media.release` or a port disconnect removes every listener; the port is then closed.
 * Commands are validated and must name the observed session.
 */
import { createSequenceCounter, parseMessage, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import { mediaCommandSchema, type MediaEvent } from "../protocol/media-messages";
import { findDemoMedia, observeMediaElement, seekMediaElement } from "./media-observer";

/** The part of `runtime.Port` the content script uses. */
export interface ContentPortLike {
  postMessage(message: MediaEvent): void;
  disconnect(): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
}

export interface MediaContentDeps {
  readonly port: ContentPortLike;
  readonly root: ParentNode;
  readonly now: () => number;
  readonly report: (error: unknown) => void;
}

/** Starts handling commands on `port`. Returns a cleanup function (also run on disconnect). */
export function runMediaContent({ port, root, now, report }: MediaContentDeps): () => void {
  let sessionId: string | null = null;
  let element: HTMLMediaElement | null = null;
  let stopObserving: (() => void) | null = null;
  const nextSeq = createSequenceCounter();

  const post = (message: MediaEvent): void => {
    try {
      port.postMessage(message);
    } catch (error: unknown) {
      // The service worker side is gone; stop observing.
      report(error);
      cleanup();
    }
  };

  const cleanup = (): void => {
    stopObserving?.();
    stopObserving = null;
    element = null;
  };

  port.onMessage.addListener((raw) => {
    const parsed = parseMessage(mediaCommandSchema, raw);
    if (!parsed.ok) {
      report(new Error(`Rejected media command (${parsed.rejection}: ${parsed.detail}).`));
      return;
    }
    const command = parsed.value;
    if (command.type === "media.observe") {
      if (sessionId !== null) return; // one session per port
      const id = command.sessionId;
      sessionId = id;
      const found = findDemoMedia(root);
      if (!found.ok) {
        post({ type: "media.unavailable", protocolVersion: PROTOCOL_VERSION, sessionId: id, seq: nextSeq(), reason: found.reason });
        return;
      }
      element = found.element;
      stopObserving = observeMediaElement(
        found.element,
        (state) => post({ type: "media.state", protocolVersion: PROTOCOL_VERSION, sessionId: id, seq: nextSeq(), state }),
        now,
      );
      return;
    }
    if (command.sessionId !== sessionId) return;
    if (command.type === "media.release") {
      cleanup();
      port.disconnect();
      return;
    }
    const outcome =
      element === null ? ({ ok: false, reason: "no_media_element" } as const) : seekMediaElement(element, command.mediaSeconds);
    post({
      type: "media.seek-result",
      protocolVersion: PROTOCOL_VERSION,
      sessionId: command.sessionId,
      requestId: command.requestId,
      outcome,
    });
  });
  port.onDisconnect.addListener(cleanup);
  return cleanup;
}
