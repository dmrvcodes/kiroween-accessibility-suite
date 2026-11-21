/**
 * Local fake caption gateway for Captions (gateway protocol v1, see fake-session.ts).
 *
 *   pnpm --filter @accessibility/captions fake-gateway
 *
 * - Listens on 127.0.0.1 only; no external network calls, no credentials.
 * - Accepts WebSocket upgrades on /stream from extension origins (or tools without an Origin);
 *   rejects web-page origins so arbitrary sites cannot use it.
 * - Discards audio after counting it. Logs counts only, never audio or transcript text.
 */
import { createServer, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { FAKE_MAX_MESSAGE_BYTES, FakeGatewaySession, type SessionOutput } from "./fake-session.ts";
import {
  acceptKey,
  encodeClose,
  encodePong,
  encodeText,
  FrameDecoder,
  FrameTooLargeError,
} from "./ws-frames.ts";

export const MAX_MESSAGE_BYTES = FAKE_MAX_MESSAGE_BYTES;

export interface FakeGatewayOptions {
  readonly port: number;
  readonly log: (line: string) => void;
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  return origin === undefined || origin.startsWith("chrome-extension://");
}

export function startFakeGateway(options: FakeGatewayOptions): Promise<Server> {
  const server = createServer((_request, response) => {
    response.writeHead(426, { "content-type": "text/plain" }).end("WebSocket upgrade required.\n");
  });

  server.on("upgrade", (request, socket: Duplex) => {
    const key = request.headers["sec-websocket-key"];
    if (request.url !== "/stream" || typeof key !== "string" || !isAllowedOrigin(request.headers.origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
    );
    handleConnection(socket, options.log);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

function handleConnection(socket: Duplex, log: (line: string) => void): void {
  const session = new FakeGatewaySession();
  const decoder = new FrameDecoder(MAX_MESSAGE_BYTES);
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let open = true;
  log("connection opened");

  const close = (code: number, reason: string): void => {
    if (!open) return;
    open = false;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    socket.end(encodeClose(code, reason));
    log(`connection closed (${code}); audio frames=${session.audioFrames} bytes=${session.audioBytes}`);
  };

  const apply = (outputs: readonly SessionOutput[]): void => {
    for (const output of outputs) {
      if (!open) return;
      switch (output.kind) {
        case "send":
          socket.write(encodeText(JSON.stringify(output.message)));
          break;
        case "schedule": {
          const timer = setTimeout(() => {
            timers.delete(timer);
            if (open) socket.write(encodeText(JSON.stringify(output.message)));
          }, output.delayMs);
          timers.add(timer);
          break;
        }
        case "close":
          close(output.code, output.reason);
          break;
      }
    }
  };

  socket.on("data", (chunk: Buffer) => {
    if (!open) return;
    try {
      for (const frame of decoder.push(chunk)) {
        switch (frame.kind) {
          case "text":
            apply(session.handleText(frame.text));
            break;
          case "binary":
            apply(session.handleBinary(frame.byteLength));
            break;
          case "ping":
            socket.write(encodePong(frame.payload));
            break;
          case "pong":
            break;
          case "close":
            close(1000, "normal closure");
            return;
        }
      }
    } catch (error: unknown) {
      log(`protocol error: ${error instanceof Error ? error.name : "unknown"}`);
      if (error instanceof FrameTooLargeError) {
        apply(session.fail("frame_too_large", "WebSocket message exceeds the maximum size."));
        if (open) close(1009, "message too large");
      } else {
        // Broken WebSocket framing: no typed message can be framed reliably, so close at the transport level.
        close(1002, "protocol error");
      }
    }
  });
  socket.on("close", () => {
    if (open) close(1006, "socket closed");
  });
  socket.on("error", (error: Error) => {
    log(`socket error: ${error.name}`);
    if (open) close(1011, "socket error");
  });
}

const isMain = import.meta.url === `file://${process.argv[1] ?? ""}`;
if (isMain) {
  const port = Number(process.env["FAKE_GATEWAY_PORT"] ?? "8787");
  startFakeGateway({ port, log: (line) => console.log(`[fake-gateway] ${line}`) }).then(
    () => console.log(`[fake-gateway] listening on ws://127.0.0.1:${port}/stream`),
    (error: unknown) => {
      console.error("[fake-gateway] failed to start:", error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
