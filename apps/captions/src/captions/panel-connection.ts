/**
 * Side panel side of the panel <-> service worker port. The panel is a view: it sends intents
 * and renders validated snapshots. If the port drops (service-worker restart), it reconnects
 * the *view* only; it never restarts capture.
 */
import { browser } from "wxt/browser";
import { parseMessage, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import type { AccessView } from "../access/access-state";
import {
  PANEL_PORT_NAME,
  panelEventSchema,
  type PanelCommand,
  type PanelEvent,
  type SessionSnapshot,
} from "../protocol/runtime-messages";
import type { ArchiveView } from "../transcript/archive-view";
import type { FailureReply, TranscriptReply } from "./archive-requests";
import type { ExportFailedReply, ExportReadyReply } from "./export-requests";
import { reportError } from "../diagnostics";

/** A panel intent without the protocol envelope. */
export type PanelIntent = PanelCommand extends infer C ? (C extends PanelCommand ? Omit<C, "protocolVersion"> : never) : never;

export interface PanelHandlers {
  onSnapshot(snapshot: SessionSnapshot): void;
  onAccess(access: AccessView): void;
  onArchive(archive: ArchiveView): void;
  onTranscript(reply: TranscriptReply): void;
  onArchiveFailure(reply: FailureReply): void;
  onNavigation(reply: NavigationReply): void;
  onExportReady(reply: ExportReadyReply): void;
  onExportFailed(reply: ExportFailedReply): void;
}

export type NavigationReply = Extract<PanelEvent, { type: "media.navigation" }>;

interface PanelPort {
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
  postMessage(message: unknown): void;
  disconnect(): void;
}

export interface PanelConnectionEnvironment {
  connect(): PanelPort;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** A missing or rejected initialization reply must not leave the panel checking forever. */
export const ACCESS_STARTUP_TIMEOUT_MS = 5_000;

const DEFAULT_ENVIRONMENT: PanelConnectionEnvironment = {
  connect: () => browser.runtime.connect({ name: PANEL_PORT_NAME }) as unknown as PanelPort,
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export class PanelConnection {
  readonly #handlers: PanelHandlers;
  readonly #environment: PanelConnectionEnvironment;
  #port: PanelPort | null = null;
  #accessStartupTimer: unknown = null;
  #closed = false;

  constructor(handlers: PanelHandlers, environment: PanelConnectionEnvironment = DEFAULT_ENVIRONMENT) {
    this.#handlers = handlers;
    this.#environment = environment;
  }

  open(): void {
    if (this.#closed || this.#port !== null) return;
    let port: PanelPort;
    try {
      port = this.#environment.connect();
    } catch (error: unknown) {
      reportError("sidepanel", error);
      this.#handlers.onAccess({ status: "none", reason: "access_initialization_failed" });
      return;
    }
    this.#port = port;
    port.onMessage.addListener((raw: unknown) => {
      const parsed = parseMessage(panelEventSchema, raw);
      if (!parsed.ok) {
        reportError("sidepanel", new Error(`Rejected panel event (${parsed.rejection}: ${parsed.detail}).`));
        return;
      }
      const event = parsed.value;
      switch (event.type) {
        case "session.snapshot":
          this.#handlers.onSnapshot(event.snapshot);
          return;
        case "access.snapshot":
          this.#clearAccessStartupTimer();
          this.#handlers.onAccess(event.access);
          return;
        case "archive.snapshot":
          this.#handlers.onArchive(event.archive);
          return;
        case "archive.transcript":
          this.#handlers.onTranscript(event);
          return;
        case "archive.failed":
          this.#handlers.onArchiveFailure(event);
          return;
        case "media.navigation":
          this.#handlers.onNavigation(event);
          return;
        case "export.ready":
          this.#handlers.onExportReady(event);
          return;
        case "export.failed":
          this.#handlers.onExportFailed(event);
          return;
      }
    });
    port.onDisconnect.addListener(() => {
      if (this.#port === port) {
        this.#port = null;
        this.#clearAccessStartupTimer();
      }
      // Reconnecting wakes the service worker and requests fresh snapshots. It never starts capture.
      if (!this.#closed) this.open();
    });

    // Register listeners before asking the worker to publish snapshots. This handshake removes the
    // connect-time ordering race that could lose the only access snapshot in a newly opened panel.
    this.#startAccessStartupTimer(port);
    try {
      port.postMessage({ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION } satisfies PanelCommand);
    } catch (error: unknown) {
      reportError("sidepanel", error);
      this.#clearAccessStartupTimer();
      this.#handlers.onAccess({ status: "none", reason: "access_initialization_failed" });
    }
  }

  send(intent: PanelIntent): void {
    this.open();
    if (this.#port === null) throw new Error("Side panel is not connected to the Captions service worker.");
    const command: PanelCommand = { ...intent, protocolVersion: PROTOCOL_VERSION };
    this.#port.postMessage(command);
  }

  close(): void {
    this.#closed = true;
    this.#clearAccessStartupTimer();
    this.#port?.disconnect();
    this.#port = null;
  }

  #startAccessStartupTimer(port: PanelPort): void {
    this.#clearAccessStartupTimer();
    this.#accessStartupTimer = this.#environment.setTimeout(() => {
      this.#accessStartupTimer = null;
      if (this.#port !== port || this.#closed) return;
      this.#handlers.onAccess({ status: "none", reason: "access_initialization_failed" });
    }, ACCESS_STARTUP_TIMEOUT_MS);
  }

  #clearAccessStartupTimer(): void {
    if (this.#accessStartupTimer === null) return;
    this.#environment.clearTimeout(this.#accessStartupTimer);
    this.#accessStartupTimer = null;
  }
}

/** The tab shown in this panel's window; the tab the user intends to caption. */
export async function getSelectedTabId(): Promise<number | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}
