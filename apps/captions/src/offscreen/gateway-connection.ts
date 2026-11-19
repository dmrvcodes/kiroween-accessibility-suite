/**
 * WebSocket client for the gateway protocol (C-4). One connection per session, no reconnect
 * (task 10), no credentials (task 6). Server messages are validated before use.
 */
import {
  GATEWAY_PROTOCOL_VERSION,
  gatewayServerMessageSchema,
  type StreamConfigureMessage,
} from "../protocol/schemas";
import { CaptionsError } from "../session/session-state";
import type { TranscriptEvent } from "../transcript/live-transcript";

export interface SocketHandlers {
  open(): void;
  message(data: unknown): void;
  error(): void;
  close(): void;
}

/** The subset of WebSocket this module needs, so tests can supply a deterministic fake. */
export interface SocketLike {
  send(data: string | Blob): void;
  close(): void;
  listen(handlers: SocketHandlers): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface GatewayConnectionOptions {
  readonly url: string;
  readonly sessionId: string;
  readonly encoding: string;
  readonly timeoutMs: number;
  readonly createSocket: SocketFactory;
  /** Aborting before the gateway is ready closes the socket and rejects with `startup_failed`. */
  readonly signal: AbortSignal;
  onTranscript(event: TranscriptEvent): void;
  /** Called once if the connection ends after it became ready, unless `close()` was called. */
  onClosed(error: CaptionsError): void;
}

export interface GatewayConnection {
  sendAudio(chunk: Blob): void;
  /** Idempotent. */
  close(): void;
}

export function openGatewayConnection(options: GatewayConnectionOptions): Promise<GatewayConnection> {
  return new Promise<GatewayConnection>((resolve, reject) => {
    let phase: "connecting" | "ready" | "closed" = "connecting";
    let timer: ReturnType<typeof setTimeout> | null = null;
    let socket: SocketLike;

    if (options.signal.aborted) {
      reject(new CaptionsError("startup_failed", "Session was stopped before the gateway connected."));
      return;
    }
    try {
      socket = options.createSocket(options.url);
    } catch (cause: unknown) {
      reject(new CaptionsError("socket_failed", "Could not create the gateway socket.", { cause }));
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

    const connection: GatewayConnection = {
      sendAudio(chunk) {
        if (phase !== "ready") return;
        try {
          socket.send(chunk);
        } catch (cause: unknown) {
          fail(new CaptionsError("socket_failed", "Sending audio to the gateway failed.", { cause }));
        }
      },
      close() {
        if (phase === "closed") return;
        phase = "closed";
        clearTimer();
        closeSocket();
      },
    };

    options.signal.addEventListener(
      "abort",
      () => {
        if (phase === "connecting") {
          fail(new CaptionsError("startup_failed", "Session was stopped before the gateway connected."));
        }
      },
      { once: true },
    );

    timer = setTimeout(
      () => fail(new CaptionsError("socket_failed", "The gateway did not respond in time.")),
      options.timeoutMs,
    );

    socket.listen({
      open() {
        const configure: StreamConfigureMessage = {
          type: "stream.configure",
          protocolVersion: GATEWAY_PROTOCOL_VERSION,
          sessionId: options.sessionId,
          encoding: options.encoding,
          language: "en",
        };
        try {
          socket.send(JSON.stringify(configure));
        } catch (cause: unknown) {
          fail(new CaptionsError("socket_failed", "Could not negotiate with the gateway.", { cause }));
        }
      },
      message(data) {
        if (phase === "closed") return;
        if (typeof data !== "string") {
          fail(new CaptionsError("socket_failed", "Gateway sent an unsupported frame."));
          return;
        }
        let json: unknown;
        try {
          json = JSON.parse(data);
        } catch (cause: unknown) {
          fail(new CaptionsError("socket_failed", "Gateway sent malformed JSON.", { cause }));
          return;
        }
        const parsed = gatewayServerMessageSchema.safeParse(json);
        if (!parsed.success) {
          fail(new CaptionsError("socket_failed", "Gateway sent an invalid message.", { cause: parsed.error }));
          return;
        }
        const message = parsed.data;
        switch (message.type) {
          case "stream.ready":
            if (phase !== "connecting" || message.sessionId !== options.sessionId) {
              fail(new CaptionsError("socket_failed", "Gateway acknowledged the wrong session."));
              return;
            }
            phase = "ready";
            clearTimer();
            resolve(connection);
            return;
          case "stream.error":
            fail(new CaptionsError("socket_failed", `Gateway rejected the stream: ${message.reason}`));
            return;
          case "transcript":
            if (phase !== "ready" || message.event.sessionId !== options.sessionId) return; // stale or early
            options.onTranscript(message.event);
            return;
        }
      },
      error() {
        fail(new CaptionsError("socket_failed", "The gateway connection failed."));
      },
      close() {
        fail(new CaptionsError("socket_failed", "The gateway connection closed."));
      },
    });
  });
}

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
