import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import {
  ACCESS_STARTUP_TIMEOUT_MS,
  PanelConnection,
  type PanelConnectionEnvironment,
  type PanelHandlers,
} from "../src/captions/panel-connection";

class FakePort {
  readonly messages: unknown[] = [];
  readonly messageListeners: Array<(message: unknown) => void> = [];
  readonly disconnectListeners: Array<() => void> = [];
  onPost: ((message: unknown) => void) | null = null;
  readonly onMessage = { addListener: (listener: (message: unknown) => void) => this.messageListeners.push(listener) };
  readonly onDisconnect = { addListener: (listener: () => void) => this.disconnectListeners.push(listener) };

  postMessage(message: unknown): void {
    this.messages.push(message);
    this.onPost?.(message);
  }

  disconnect(): void {
    for (const listener of this.disconnectListeners) listener();
  }

  emit(message: unknown): void {
    for (const listener of this.messageListeners) listener(message);
  }
}

function harness() {
  const port = new FakePort();
  let timer: (() => void) | null = null;
  const cleared: unknown[] = [];
  const environment: PanelConnectionEnvironment = {
    connect: () => port,
    setTimeout: (callback, delayMs) => {
      expect(delayMs).toBe(ACCESS_STARTUP_TIMEOUT_MS);
      timer = callback;
      return "access-startup";
    },
    clearTimeout: (handle) => {
      cleared.push(handle);
      timer = null;
    },
  };
  const handlers: PanelHandlers = {
    onSnapshot: vi.fn(),
    onAccess: vi.fn(),
    onArchive: vi.fn(),
    onTranscript: vi.fn(),
    onArchiveFailure: vi.fn(),
    onNavigation: vi.fn(),
    onExportReady: vi.fn(),
    onExportFailed: vi.fn(),
  };
  const connection = new PanelConnection(handlers, environment);
  return {
    port,
    handlers,
    connection,
    fireTimer: () => {
      const callback = timer;
      timer = null;
      callback?.();
    },
    cleared,
  };
}

describe("PanelConnection access startup (C-1, C-3)", () => {
  it("leaves checking through the old dropped-snapshot interval, then reaches an actionable locked state by the deadline", () => {
    const h = harness();
    h.connection.open();

    expect(h.port.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION }]);
    expect(h.handlers.onAccess).not.toHaveBeenCalled();

    // Regression: staging lost its only connect-time access snapshot and stayed checking for >15 s.
    // A missing initialization reply now has a deterministic terminal state after five seconds.
    h.fireTimer();
    expect(h.handlers.onAccess).toHaveBeenCalledWith({ status: "none", reason: "access_initialization_failed" });
  });

  it("installs the listener before requesting snapshots and cancels the deadline on a valid access reply", () => {
    const h = harness();
    h.port.onPost = (message) => {
      expect(message).toEqual({ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION });
      expect(h.port.messageListeners).toHaveLength(1);
      h.port.emit({
        type: "access.snapshot",
        protocolVersion: PROTOCOL_VERSION,
        access: { status: "ready", expiresAt: 600_000 },
      });
    };

    h.connection.open();
    expect(h.handlers.onAccess).toHaveBeenCalledWith({ status: "ready", expiresAt: 600_000 });
    expect(h.cleared).toEqual(["access-startup"]);
    h.fireTimer();
    expect(h.handlers.onAccess).toHaveBeenCalledTimes(1);
  });
});
