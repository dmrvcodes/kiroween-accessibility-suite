import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import {
  ACCESS_STARTUP_TIMEOUT_MS,
  PANEL_RECONNECT_DELAY_MS,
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

class FakeClock {
  #now = 0;
  #nextId = 0;
  readonly #tasks = new Map<number, { readonly due: number; readonly callback: () => void }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    this.#nextId += 1;
    this.#tasks.set(this.#nextId, { due: this.#now + delayMs, callback });
    return this.#nextId;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === "number") this.#tasks.delete(handle);
  }

  advanceBy(milliseconds: number): void {
    const target = this.#now + milliseconds;
    while (true) {
      const next = [...this.#tasks.entries()]
        .filter(([, task]) => task.due <= target)
        .sort(([leftId, left], [rightId, right]) => left.due - right.due || leftId - rightId)[0];
      if (next === undefined) break;
      const [id, task] = next;
      this.#tasks.delete(id);
      this.#now = task.due;
      task.callback();
    }
    this.#now = target;
  }

  get pendingCount(): number {
    return this.#tasks.size;
  }

  get pendingDelays(): readonly number[] {
    return [...this.#tasks.values()].map((task) => task.due - this.#now).sort((left, right) => left - right);
  }
}

function accessSnapshot(expiresAt = 600_000): unknown {
  return {
    type: "access.snapshot",
    protocolVersion: PROTOCOL_VERSION,
    access: { status: "ready", expiresAt },
  };
}

function harness(connect?: () => FakePort) {
  const clock = new FakeClock();
  const ports: FakePort[] = [];
  const connectPort = connect ?? (() => {
    const port = new FakePort();
    ports.push(port);
    return port;
  });
  const environment: PanelConnectionEnvironment = {
    connect: connectPort,
    setTimeout: (callback, delayMs) => clock.setTimeout(callback, delayMs),
    clearTimeout: (handle) => clock.clearTimeout(handle),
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
  return { clock, ports, handlers, connection };
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  consoleError.mockRestore();
});

describe("PanelConnection access startup (C-1, C-3)", () => {
  it("reaches an actionable locked state when a stable port never returns an access snapshot", () => {
    const h = harness();
    h.connection.open();

    expect(h.ports[0]?.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "open" }]);
    expect(h.handlers.onAccess).not.toHaveBeenCalled();
    expect(h.clock.pendingDelays).toEqual([ACCESS_STARTUP_TIMEOUT_MS]);

    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS);

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({
      status: "none",
      reason: "access_initialization_failed",
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[captions/sidepanel]",
      "Error: Access snapshot missing at initialization deadline.",
    );
    expect(h.clock.pendingCount).toBe(0);
  });

  it("keeps the first deadline across repeated disconnects and reports failure exactly once", () => {
    const h = harness();
    h.connection.open();

    h.ports[0]?.disconnect();
    expect(h.clock.pendingDelays).toEqual([PANEL_RECONNECT_DELAY_MS, ACCESS_STARTUP_TIMEOUT_MS]);
    h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS);
    h.ports[1]?.disconnect();
    h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS);
    h.ports[2]?.disconnect();

    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS - 2 * PANEL_RECONNECT_DELAY_MS - 1);
    expect(h.handlers.onAccess).not.toHaveBeenCalled();
    h.clock.advanceBy(1);

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({
      status: "none",
      reason: "access_initialization_failed",
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[captions/sidepanel]",
      "Error: Panel port disconnected before access snapshot.",
    );
    expect(consoleError).toHaveBeenCalledWith(
      "[captions/sidepanel]",
      "Error: Access initialization deadline expired after panel port disconnect.",
    );

    h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS);
    h.ports[3]?.disconnect();
    h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS + ACCESS_STARTUP_TIMEOUT_MS);
    expect(h.handlers.onAccess).toHaveBeenCalledTimes(1);

    h.connection.close();
    expect(h.clock.pendingCount).toBe(0);
  });

  it("accepts a valid access snapshot from a later port and cancels the original deadline", () => {
    const h = harness();
    h.connection.open();
    h.ports[0]?.disconnect();
    h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS);

    const laterPort = h.ports[1];
    expect(laterPort?.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "reconnect" }]);
    laterPort?.emit(accessSnapshot());

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({ status: "ready", expiresAt: 600_000 });
    expect(h.clock.pendingCount).toBe(0);
    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS);
    expect(h.handlers.onAccess).toHaveBeenCalledTimes(1);
  });

  it("installs the listener before requesting snapshots", () => {
    const port = new FakePort();
    port.onPost = (message) => {
      expect(message).toEqual({ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "open" });
      expect(port.messageListeners).toHaveLength(1);
      port.emit(accessSnapshot());
    };
    const h = harness(() => port);

    h.connection.open();

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({ status: "ready", expiresAt: 600_000 });
    expect(h.clock.pendingCount).toBe(0);
  });

  it("close cancels the access deadline and pending reconnect work", () => {
    const h = harness();
    h.connection.open();
    h.ports[0]?.disconnect();
    expect(h.clock.pendingCount).toBe(2);

    h.connection.close();
    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS + PANEL_RECONNECT_DELAY_MS);

    expect(h.handlers.onAccess).not.toHaveBeenCalled();
    expect(h.ports).toHaveLength(1);
    expect(h.clock.pendingCount).toBe(0);
  });

  it("reactivates the same instance after the StrictMode open-close-open sequence", () => {
    const h = harness();

    h.connection.open();
    h.connection.close();
    h.connection.open();

    expect(h.ports).toHaveLength(2);
    expect(h.ports[1]?.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "open" }]);
    expect(h.clock.pendingDelays).toEqual([ACCESS_STARTUP_TIMEOUT_MS]);

    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS);

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({
      status: "none",
      reason: "access_initialization_failed",
    });
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      "[captions/sidepanel]",
      "Error: Access snapshot missing at initialization deadline.",
    );
    expect(h.clock.pendingCount).toBe(0);
  });

  it("ignores late callbacks from the first lifecycle after reopening", () => {
    const h = harness();
    h.connection.open();
    const firstPort = h.ports[0];
    h.connection.close();
    h.connection.open();
    const secondPort = h.ports[1];

    firstPort?.emit(accessSnapshot(100));
    firstPort?.disconnect();
    h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS);

    expect(h.handlers.onAccess).not.toHaveBeenCalled();
    expect(h.ports).toHaveLength(2);
    expect(secondPort?.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "open" }]);
    expect(h.clock.pendingDelays).toEqual([ACCESS_STARTUP_TIMEOUT_MS - PANEL_RECONNECT_DELAY_MS]);

    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS - PANEL_RECONNECT_DELAY_MS);
    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({
      status: "none",
      reason: "access_initialization_failed",
    });
  });

  it("marks only the first initialization of a view as open; worker-restart reconnects say reconnect (Task 15.c)", () => {
    const h = harness();
    h.connection.open();
    h.ports[0]?.emit(accessSnapshot());

    // Chrome stops an idle service worker about every 30 s while the panel stays open.
    for (let restart = 1; restart <= 3; restart += 1) {
      h.ports[restart - 1]?.disconnect();
      h.clock.advanceBy(PANEL_RECONNECT_DELAY_MS);
      expect(h.ports[restart]?.messages).toEqual([
        { type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "reconnect" },
      ]);
    }

    // A command sent while the port is down reconnects lazily; that is not a new view either.
    h.ports[3]?.disconnect();
    h.connection.send({ type: "session.stop", sessionId: "session-1" });
    expect(h.ports[4]?.messages[0]).toEqual({ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "reconnect" });

    // Closing and reopening the panel starts a new view.
    h.connection.close();
    h.connection.open();
    expect(h.ports[5]?.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "open" }]);
    const opens = h.ports.flatMap((port) => port.messages).filter((message) => (message as { reason?: string }).reason === "open");
    expect(opens).toHaveLength(2);
  });

  it("accepts the second lifecycle access snapshot and clears its fresh deadline", () => {
    const h = harness();
    h.connection.open();
    h.connection.close();
    h.connection.open();

    h.ports[1]?.emit(accessSnapshot());

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({ status: "ready", expiresAt: 600_000 });
    expect(h.clock.pendingCount).toBe(0);
    h.clock.advanceBy(ACCESS_STARTUP_TIMEOUT_MS);
    expect(h.handlers.onAccess).toHaveBeenCalledTimes(1);
  });

  it("does not let send revive a connection after close", () => {
    const h = harness();
    h.connection.open();
    h.connection.close();

    expect(() => h.connection.send({ type: "session.stop", sessionId: "session-1" })).toThrow(
      "Side panel connection is closed. Open it before sending a command.",
    );
    expect(h.ports).toHaveLength(1);
    expect(h.clock.pendingCount).toBe(0);
  });

  it("turns a thrown port connection into one actionable state without leaked timers", () => {
    const h = harness(() => {
      throw new Error("arbitrary platform detail must not be logged");
    });

    h.connection.open();

    expect(h.handlers.onAccess).toHaveBeenCalledExactlyOnceWith({
      status: "none",
      reason: "access_initialization_failed",
    });
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      "[captions/sidepanel]",
      "Error: Panel port connection failed before access snapshot.",
    );
    expect(consoleError).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining("arbitrary platform detail"));
    expect(h.clock.pendingCount).toBe(0);
  });
});
