/**
 * WebSocket client for gateway protocol v1 (C-3, C-4, C-5). One connection is one gateway stream;
 * the offscreen controller opens a new connection for each reconnect attempt (Task 10). Every
 * failure is a `GatewayConnectionError` whose `loss` says why, so the reconnect policy can
 * classify it without parsing diagnostics. The short-lived stream credential travels in `stream.configure` (browsers cannot
 * set an Authorization header on a WebSocket) and is never logged or put in a diagnostic.
 *
 * Rejection policy: every gateway message is validated before use. A message that is not
 * accepted (non-text, malformed JSON or shape, unsupported version, another session's ID,
 * duplicate or out-of-order `seq`, or a message in the wrong phase) is never applied. The
 * connection then fails closed, because one socket carries one session and a violation means
 * the stream can no longer be trusted. A version mismatch fails with `protocol_mismatch`;
 * every other violation with `socket_failed`.
 */
import {
  createSequenceGuard,
  gatewayServerMessageSchema,
  parseMessage,
  PROTOCOL_VERSION,
  type AudioFrameHeader,
  type ClientStreamEndMessage,
  type GatewayEndCode,
  type GatewayEndReason,
  type Pcm16Format,
  type StreamConfigureMessage,
  type TranscriptEvent,
} from "@accessibility/core/speech-protocol";
import type { Pcm16AudioFrame } from "../audio/audio-frame";
import { CaptionsError, type CaptionFailureCode } from "../session/session-state";
import type { ConnectionLoss } from "./reconnect-policy";

/** A connection failure with its typed cause. */
export class GatewayConnectionError extends CaptionsError {
  readonly loss: ConnectionLoss;

  constructor(code: CaptionFailureCode, diagnostic: string, loss: ConnectionLoss, options?: { readonly cause?: unknown }) {
    super(code, diagnostic, options);
    this.name = "GatewayConnectionError";
    this.loss = loss;
  }
}

/** The typed loss of a connection error, or null for an error without one (never retried). */
export function connectionLossOf(error: unknown): ConnectionLoss | null {
  return error instanceof GatewayConnectionError ? error.loss : null;
}

export interface SocketHandlers {
  open(): void;
  message(data: unknown): void;
  error(): void;
  close(): void;
}

/** The subset of WebSocket this module needs, so tests can supply a deterministic fake. */
export interface SocketLike {
  send(data: string | ArrayBuffer): void;
  close(): void;
  listen(handlers: SocketHandlers): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface GatewayConnectionOptions {
  readonly url: string;
  readonly sessionId: string;
  /** Short-lived stream credential (Task 6). */
  readonly credential: string;
  readonly format: Pcm16Format;
  readonly timeoutMs: number;
  readonly createSocket: SocketFactory;
  /** Aborting before the gateway is ready closes the socket and rejects with `startup_failed`. */
  readonly signal: AbortSignal;
  onTranscript(event: TranscriptEvent): void;
  /** Called once if the connection ends after it became ready, unless `close()` was called. */
  onClosed(error: CaptionsError): void;
}

export interface GatewayConnection {
  /** Sends an `audio.frame` header and then PCM as one binary message. */
  sendAudio(frame: Pcm16AudioFrame): void;
  /** Idempotent. */
  close(): void;
}

export function openGatewayConnection(options: GatewayConnectionOptions): Promise<GatewayConnection> {
  return new Promise<GatewayConnection>((resolve, reject) => {
    let phase: "connecting" | "ready" | "closed" = "connecting";
    let timer: ReturnType<typeof setTimeout> | null = null;
    let socket: SocketLike;
    const serverSequence = createSequenceGuard();

    if (options.signal.aborted) {
      reject(new GatewayConnectionError("startup_failed", "Session was stopped before the gateway connected.", ABORTED));
      return;
    }
    try {
      socket = options.createSocket(options.url);
    } catch (cause: unknown) {
      reject(new GatewayConnectionError("socket_failed", "Could not create the gateway socket.", SOCKET_ERROR, { cause }));
      return;
    }

    const clearTimer = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const closeSocket = (): void => {
      try {
        socket.close();
      } catch (cause: unknown) {
        // Closing an already-closed socket is not a user-visible failure, but record it.
        console.error("Gateway socket close failed", cause instanceof Error ? cause.name : cause);
      }
    };

    const fail = (error: CaptionsError): void => {
      if (phase === "closed") return;
      const wasReady = phase === "ready";
      phase = "closed";
      clearTimer();
      closeSocket();
      if (wasReady) options.onClosed(error);
      else reject(error);
    };

    const violation = (diagnostic: string): void =>
      fail(new GatewayConnectionError("socket_failed", diagnostic, { kind: "protocol_violation" }));

    const connection: GatewayConnection = {
      sendAudio(frame) {
        if (phase !== "ready") return;
        const header: AudioFrameHeader = {
          type: "audio.frame",
          protocolVersion: PROTOCOL_VERSION,
          sessionId: options.sessionId,
          seq: frame.seq,
          byteLength: frame.pcm.byteLength,
          startSample: frame.startSample,
          sampleCount: frame.sampleCount,
        };
        try {
          socket.send(JSON.stringify(header));
          socket.send(frame.pcm);
        } catch (cause: unknown) {
          fail(new GatewayConnectionError("socket_failed", "Sending audio to the gateway failed.", { kind: "send_failed" }, { cause }));
        }
      },
      close() {
        if (phase === "closed") return;
        const wasReady = phase === "ready";
        phase = "closed";
        clearTimer();
        if (wasReady) {
          // Typed, deliberate end so the gateway can tell Stop from a lost connection.
          const end: ClientStreamEndMessage = {
            type: "stream.end",
            protocolVersion: PROTOCOL_VERSION,
            sessionId: options.sessionId,
            reason: { code: "client_stop" },
          };
          try {
            socket.send(JSON.stringify(end));
          } catch (cause: unknown) {
            // The socket is closed next either way; record why the typed end was not delivered.
            console.error("Gateway stream.end send failed", cause instanceof Error ? cause.name : cause);
          }
        }
        closeSocket();
      },
    };

    options.signal.addEventListener(
      "abort",
      () => {
        if (phase === "connecting") {
          fail(new GatewayConnectionError("startup_failed", "Session was stopped before the gateway connected.", ABORTED));
        }
      },
      { once: true },
    );

    timer = setTimeout(
      () =>
        fail(new GatewayConnectionError("socket_failed", "The gateway did not respond in time.", { kind: "ready_timeout" })),
      options.timeoutMs,
    );

    const handleText = (data: string): void => {
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch (cause: unknown) {
        fail(
          new GatewayConnectionError("socket_failed", "Gateway sent malformed JSON.", { kind: "protocol_violation" }, { cause }),
        );
        return;
      }
      const parsed = parseMessage(gatewayServerMessageSchema, json);
      if (!parsed.ok) {
        if (parsed.rejection === "unsupported_version") {
          fail(
            new GatewayConnectionError("protocol_mismatch", `Gateway protocol mismatch: ${parsed.detail}.`, {
              kind: "protocol_mismatch",
            }),
          );
        } else {
          violation(`Gateway sent an invalid message (${parsed.detail}).`);
        }
        return;
      }
      const message = parsed.value;

      // `stream.end` may have a null session ID when the gateway rejected the stream before configuration.
      const forThisSession =
        message.sessionId === options.sessionId || (message.type === "stream.end" && message.sessionId === null);
      if (!forThisSession) {
        violation("Gateway sent a message for a different session.");
        return;
      }
      const rejection = serverSequence.check(message.seq);
      if (rejection !== null) {
        violation(`Gateway message sequence rejected (${rejection}).`);
        return;
      }
      switch (message.type) {
        case "stream.end":
          fail(endReasonToError(message.reason));
          return;
        case "stream.ready":
          if (phase !== "connecting") {
            violation("Gateway acknowledged the stream twice.");
            return;
          }
          phase = "ready";
          clearTimer();
          resolve(connection);
          return;
        case "transcript":
          if (phase !== "ready") {
            violation("Gateway sent a transcript before the stream was ready.");
            return;
          }
          options.onTranscript(message.event);
          return;
      }
    };

    socket.listen({
      open() {
        const configure: StreamConfigureMessage = {
          type: "stream.configure",
          protocolVersion: PROTOCOL_VERSION,
          sessionId: options.sessionId,
          encoding: options.format.encoding,
          sampleRateHz: options.format.sampleRateHz,
          channels: options.format.channels,
          language: "en",
          credential: options.credential,
        };
        try {
          socket.send(JSON.stringify(configure));
        } catch (cause: unknown) {
          fail(
            new GatewayConnectionError("socket_failed", "Could not negotiate with the gateway.", { kind: "send_failed" }, { cause }),
          );
        }
      },
      message(data) {
        if (phase === "closed") return;
        if (typeof data !== "string") {
          violation("Gateway sent an unsupported frame.");
          return;
        }
        handleText(data);
      },
      error() {
        fail(new GatewayConnectionError("socket_failed", "The gateway connection failed.", SOCKET_ERROR));
      },
      close() {
        fail(new GatewayConnectionError("socket_failed", "The gateway connection closed.", { kind: "socket_closed" }));
      },
    });
  });
}

/** Gateway end codes with their own user-facing reason (C-3); every other code is `socket_failed`. */
export function failureCodeForEnd(code: GatewayEndCode): CaptionFailureCode {
  switch (code) {
    case "unsupported_version":
      return "protocol_mismatch";
    case "unauthorized":
      return "unauthorized";
    case "quota_exhausted":
      return "quota_exhausted";
    case "concurrency_limit":
      return "concurrency_limit";
    case "server_busy":
      return "gateway_busy";
    default:
      return "socket_failed";
  }
}

function endReasonToError(reason: GatewayEndReason): GatewayConnectionError {
  const diagnostic = `Gateway ended the stream: ${reason.code} (${reason.message})`;
  return new GatewayConnectionError(failureCodeForEnd(reason.code), diagnostic, { kind: "gateway_end", code: reason.code });
}

const ABORTED: ConnectionLoss = { kind: "aborted" };
const SOCKET_ERROR: ConnectionLoss = { kind: "socket_error" };

/** Adapts the browser WebSocket to `SocketLike`. */
export const createBrowserSocket: SocketFactory = (url) => {
  const ws = new WebSocket(url);
  return {
    send: (data) => ws.send(data),
    close: () => ws.close(1000, "client stop"),
    listen: (handlers) => {
      ws.addEventListener("open", () => handlers.open());
      ws.addEventListener("message", (event: MessageEvent<unknown>) => handlers.message(event.data));
      ws.addEventListener("error", () => handlers.error());
      ws.addEventListener("close", () => handlers.close());
    },
  };
};
