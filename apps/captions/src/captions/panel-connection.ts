/**
 * Side panel side of the panel <-> service worker port. The panel is a view: it sends intents
 * and renders validated snapshots. If the port drops (service-worker restart), it reconnects
 * the *view* only; it never restarts capture.
 *
 * `panel.initialize` says whether it starts a view (`open`) or restores the port after the
 * service worker stopped (`reconnect`). Chrome stops an idle worker about every 30 s while the
 * panel stays open, so only `open` may trigger the gateway pre-warm (Task 15.c); otherwise an
 * open panel would keep a sleeping hosted gateway awake.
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
/** Yield before reconnecting so a disconnecting port cannot cause synchronous recursive opens. */
export const PANEL_RECONNECT_DELAY_MS = 100;

const DEFAULT_ENVIRONMENT: PanelConnectionEnvironment = {
  connect: () => browser.runtime.connect({ name: PANEL_PORT_NAME }) as unknown as PanelPort,
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

type AccessInitialization = "not_started" | "pending" | "resolved" | "failed";

export class PanelConnection {
  readonly #handlers: PanelHandlers;
  readonly #environment: PanelConnectionEnvironment;
  #port: PanelPort | null = null;
  #accessStartupTimer: unknown = null;
  #reconnectTimer: unknown = null;
  #accessInitialization: AccessInitialization = "not_started";
  #reportedPreSnapshotDisconnect = false;
  #closed = false;
  /** True once this view lifecycle has sent its first `panel.initialize`. */
  #initialized = false;

  constructor(handlers: PanelHandlers, environment: PanelConnectionEnvironment = DEFAULT_ENVIRONMENT) {
    this.#handlers = handlers;
    this.#environment = environment;
  }

  open(): void {
    if (this.#port !== null) return;
    if (this.#closed) {
      // React StrictMode deliberately runs effect setup -> cleanup -> setup on the same
      // memoized instance. Treat a deliberate open after close as a fresh view lifecycle.
      this.#closed = false;
      this.#accessInitialization = "not_started";
      this.#reportedPreSnapshotDisconnect = false;
      this.#initialized = false;
    }
    this.#clearReconnectTimer();
    this.#startAccessStartupDeadline();

    let port: PanelPort;
    try {
      port = this.#environment.connect();
    } catch {
      this.#failAccessInitialization("Panel port connection failed before access snapshot.");
      return;
    }
    this.#port = port;
    port.onMessage.addListener((raw: unknown) => {
      if (this.#closed || this.#port !== port) return;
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
          this.#resolveAccessInitialization();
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
      if (this.#port !== port) return;
      this.#port = null;
      if (this.#closed) return;
      if (this.#accessInitialization === "pending" && !this.#reportedPreSnapshotDisconnect) {
        this.#reportedPreSnapshotDisconnect = true;
        reportError("sidepanel", new Error("Panel port disconnected before access snapshot."));
      }
      // Reconnecting wakes the service worker and requests fresh snapshots. It never starts capture.
      this.#scheduleReconnect();
    });

    // Register listeners before asking the worker to publish snapshots. This handshake removes the
    // connect-time ordering race that could lose the only access snapshot in a newly opened panel.
    const reason = this.#initialized ? "reconnect" : "open";
    this.#initialized = true;
    try {
      port.postMessage({ type: "panel.initialize", protocolVersion: PROTOCOL_VERSION, reason } satisfies PanelCommand);
    } catch {
      this.#failAccessInitialization("Panel initialization request failed before access snapshot.");
    }
  }

  send(intent: PanelIntent): void {
    if (this.#closed) throw new Error("Side panel connection is closed. Open it before sending a command.");
    this.open();
    if (this.#port === null) throw new Error("Side panel is not connected to the Captions service worker.");
    const command: PanelCommand = { ...intent, protocolVersion: PROTOCOL_VERSION };
    this.#port.postMessage(command);
  }

  close(): void {
    this.#closed = true;
    this.#clearAccessStartupTimer();
    this.#clearReconnectTimer();
    this.#port?.disconnect();
    this.#port = null;
  }

  #startAccessStartupDeadline(): void {
    if (this.#accessInitialization !== "not_started") return;
    this.#accessInitialization = "pending";
    this.#accessStartupTimer = this.#environment.setTimeout(() => {
      this.#accessStartupTimer = null;
      if (this.#closed || this.#accessInitialization !== "pending") return;
      const diagnostic = this.#reportedPreSnapshotDisconnect
        ? "Access initialization deadline expired after panel port disconnect."
        : "Access snapshot missing at initialization deadline.";
      this.#failAccessInitialization(diagnostic);
    }, ACCESS_STARTUP_TIMEOUT_MS);
  }

  #resolveAccessInitialization(): void {
    if (this.#accessInitialization !== "pending") return;
    this.#accessInitialization = "resolved";
    this.#clearAccessStartupTimer();
  }

  #failAccessInitialization(diagnostic: string): void {
    if (this.#accessInitialization !== "pending") return;
    this.#accessInitialization = "failed";
    this.#clearAccessStartupTimer();
    reportError("sidepanel", new Error(diagnostic));
    this.#handlers.onAccess({ status: "none", reason: "access_initialization_failed" });
  }

  #scheduleReconnect(): void {
    if (this.#closed || this.#reconnectTimer !== null) return;
    this.#reconnectTimer = this.#environment.setTimeout(() => {
      this.#reconnectTimer = null;
      this.open();
    }, PANEL_RECONNECT_DELAY_MS);
  }

  #clearAccessStartupTimer(): void {
    if (this.#accessStartupTimer === null) return;
    this.#environment.clearTimeout(this.#accessStartupTimer);
    this.#accessStartupTimer = null;
  }

  #clearReconnectTimer(): void {
    if (this.#reconnectTimer === null) return;
    this.#environment.clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
  }
}

/** The tab shown in this panel's window; the tab the user intends to caption. */
export async function getSelectedTabId(): Promise<number | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}
