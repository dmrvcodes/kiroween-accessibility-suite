// @vitest-environment jsdom
import { StrictMode, useEffect, useMemo, useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import type { AccessView } from "../src/access/access-state";
import {
  PanelConnection,
  type PanelConnectionEnvironment,
  type PanelHandlers,
} from "../src/captions/panel-connection";

class StrictModePort {
  readonly messages: unknown[] = [];
  readonly messageListeners: Array<(message: unknown) => void> = [];
  readonly disconnectListeners: Array<() => void> = [];
  disconnectCount = 0;
  onPost: ((message: unknown) => void) | null = null;
  readonly onMessage = { addListener: (listener: (message: unknown) => void) => this.messageListeners.push(listener) };
  readonly onDisconnect = { addListener: (listener: () => void) => this.disconnectListeners.push(listener) };

  postMessage(message: unknown): void {
    this.messages.push(message);
    this.onPost?.(message);
  }

  disconnect(): void {
    this.disconnectCount += 1;
    for (const listener of this.disconnectListeners) listener();
  }

  emit(message: unknown): void {
    for (const listener of this.messageListeners) listener(message);
  }
}

function RootLikeConnectionHook({ environment }: { readonly environment: PanelConnectionEnvironment }) {
  const [access, setAccess] = useState<AccessView | null>(null);
  const connection = useMemo(() => {
    const handlers: PanelHandlers = {
      onSnapshot: () => undefined,
      onAccess: setAccess,
      onArchive: () => undefined,
      onTranscript: () => undefined,
      onArchiveFailure: () => undefined,
      onNavigation: () => undefined,
      onExportReady: () => undefined,
      onExportFailed: () => undefined,
    };
    return new PanelConnection(handlers, environment);
  }, [environment]);

  useEffect(() => {
    connection.open();
    return () => connection.close();
  }, [connection]);

  return <output>{access === null ? "checking" : access.status}</output>;
}

afterEach(cleanup);

describe("PanelConnection React StrictMode lifecycle (C-1, C-3)", () => {
  it("receives access after the simulated cleanup reopens the memoized connection", async () => {
    const ports: StrictModePort[] = [];
    const timers = new Map<number, ReturnType<typeof setTimeout>>();
    let nextTimer = 0;
    const environment: PanelConnectionEnvironment = {
      connect: () => {
        const port = new StrictModePort();
        ports.push(port);
        if (ports.length === 2) {
          port.onPost = () => {
            port.emit({
              type: "access.snapshot",
              protocolVersion: PROTOCOL_VERSION,
              access: { status: "ready", expiresAt: 600_000 },
            });
          };
        }
        return port;
      },
      setTimeout: (callback, delayMs) => {
        nextTimer += 1;
        timers.set(nextTimer, setTimeout(callback, delayMs));
        return nextTimer;
      },
      clearTimeout: (handle) => {
        if (typeof handle !== "number") return;
        const timer = timers.get(handle);
        if (timer !== undefined) clearTimeout(timer);
        timers.delete(handle);
      },
    };

    render(
      <StrictMode>
        <RootLikeConnectionHook environment={environment} />
      </StrictMode>,
    );

    expect(await screen.findByText("ready")).toBeTruthy();
    expect(ports).toHaveLength(2);
    expect(ports[0]?.disconnectCount).toBe(1);
    expect(ports[1]?.messages).toEqual([{ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason: "open" }]);
    expect(timers).toHaveLength(0);
  });
});
