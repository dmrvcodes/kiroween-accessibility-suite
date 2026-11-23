/**
 * Minimal upstream WebSocket port for provider adapters, so the Deepgram adapter can be
 * tested with a fake transport. `createWsSocketFactory` is the production implementation.
 *
 * Contract for implementations:
 * - `upgradeRejected(status)` reports a non-101 handshake response. Its body is discarded
 *   unread, so provider error payloads never reach the gateway.
 * - Only text frames are passed to `message`; binary frames are dropped.
 * - `close` is reported at most once, after `open`, `upgradeRejected` or `error`.
 */
import { WebSocket, type RawData } from "ws";

export interface ProviderSocket {
  /** Bytes queued but not yet written to the network. */
  readonly bufferedAmount: number;
  send(data: string | Uint8Array): void;
  /** Graceful close handshake. */
  close(code: number): void;
  /** Immediate teardown. */
  terminate(): void;
}

export interface ProviderSocketEvents {
  open(): void;
  message(text: string): void;
  upgradeRejected(status: number): void;
  error(): void;
  close(code: number): void;
}

export interface ProviderSocketRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export type ProviderSocketFactory = (request: ProviderSocketRequest, events: ProviderSocketEvents) => ProviderSocket;

/** Upper bound for one provider message; Deepgram results are a few KiB. */
const MAX_PROVIDER_MESSAGE_BYTES = 1024 * 1024;

function rawDataToText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  return data.toString("utf8");
}

export function createWsSocketFactory(options: { readonly handshakeTimeoutMs: number }): ProviderSocketFactory {
  return (request, events) => {
    const socket = new WebSocket(request.url, {
      headers: { ...request.headers },
      handshakeTimeout: options.handshakeTimeoutMs,
      maxPayload: MAX_PROVIDER_MESSAGE_BYTES,
      perMessageDeflate: false,
      followRedirects: false,
    });
    socket.on("open", () => events.open());
    socket.on("message", (data, isBinary) => {
      if (!isBinary) events.message(rawDataToText(data));
    });
    socket.on("unexpected-response", (_request, response) => {
      events.upgradeRejected(response.statusCode ?? 0);
      // Discard the body unread, then abort the handshake (ws emits error and close next).
      response.resume();
      socket.terminate();
    });
    // The error object can contain the URL or response details; only the fact is reported.
    socket.on("error", () => events.error());
    socket.on("close", (code) => events.close(code));
    return {
      get bufferedAmount() {
        return socket.bufferedAmount;
      },
      send: (data) => socket.send(data),
      close: (code) => socket.close(code),
      terminate: () => socket.terminate(),
    };
  };
}
