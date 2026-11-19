import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { FakeGatewaySession } from "../fake-gateway/fake-session";
import { isAllowedOrigin, startFakeGateway } from "../fake-gateway/server";
import { gatewayServerMessageSchema, type GatewayServerMessage } from "../src/protocol/schemas";

let server: Server | null = null;

afterEach(async () => {
  const current = server;
  server = null;
  if (current !== null) {
    current.closeAllConnections();
    await new Promise<void>((resolve) => current.close(() => resolve()));
  }
});

describe("FakeGatewaySession", () => {
  it("rejects audio before configuration and malformed configuration", () => {
    expect(new FakeGatewaySession().handleBinary(10).at(-1)).toMatchObject({ kind: "close", code: 1008 });
    expect(new FakeGatewaySession().handleText('{"type":"stream.configure"}').at(-1)).toMatchObject({ kind: "close" });
  });

  it("only allows extension origins or non-browser clients", () => {
    expect(isAllowedOrigin("chrome-extension://abc")).toBe(true);
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin("https://example.com")).toBe(false);
  });
});

describe("fake gateway over a real WebSocket (C-4)", () => {
  it("emits interim then final events, validated by the extension schema", async () => {
    server = await startFakeGateway({ port: 0, log: () => undefined });
    const { port } = server.address() as AddressInfo;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/stream`);
    const messages: GatewayServerMessage[] = [];

    const done = new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => {
        socket.send(
          JSON.stringify({
            type: "stream.configure",
            protocolVersion: 1,
            sessionId: "s1",
            encoding: "audio/webm",
            language: "en",
          }),
        );
      });
      socket.addEventListener("message", (event: MessageEvent<unknown>) => {
        const parsed = gatewayServerMessageSchema.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) {
          reject(parsed.error);
          return;
        }
        messages.push(parsed.data);
        if (parsed.data.type === "stream.ready") socket.send(new Uint8Array(2048));
        if (parsed.data.type === "transcript" && parsed.data.event.segmentId === "seg-2" && parsed.data.event.type === "final") {
          resolve();
        }
      });
      socket.addEventListener("error", () => reject(new Error("socket error")));
    });

    await done;
    socket.close();
    const kinds = messages.map((m) => (m.type === "transcript" ? `${m.event.type}:${m.event.segmentId}` : m.type));
    expect(kinds).toEqual([
      "stream.ready",
      "interim:seg-1",
      "interim:seg-1",
      "final:seg-1",
      "interim:seg-2",
      "final:seg-2",
    ]);
    expect(messages.every((m) => m.type !== "transcript" || m.event.sessionId === "s1")).toBe(true);
  }, 10_000);
});
