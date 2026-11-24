/**
 * Side panel side of the panel <-> service worker port. The panel is a view: it sends intents
 * and renders validated snapshots. If the port drops (service-worker restart), it reconnects
 * the *view* only; it never restarts capture.
 */
import { browser, type Browser } from "wxt/browser";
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

/** A panel intent without the protocol envelope. */
export type PanelIntent = PanelCommand extends infer C ? (C extends PanelCommand ? Omit<C, "protocolVersion"> : never) : never;
import { reportError } from "../diagnostics";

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

export class PanelConnection {
  readonly #handlers: PanelHandlers;
  #port: Browser.runtime.Port | null = null;
  #closed = false;

  constructor(handlers: PanelHandlers) {
    this.#handlers = handlers;
  }

  open(): void {
    if (this.#closed || this.#port !== null) return;
    const port = browser.runtime.connect({ name: PANEL_PORT_NAME });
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
      if (this.#port === port) this.#port = null;
      // Reconnecting wakes the service worker and fetches the current snapshot.
      if (!this.#closed) this.open();
    });
  }

  send(intent: PanelIntent): void {
    this.open();
    if (this.#port === null) throw new Error("Side panel is not connected to the Captions service worker.");
    const command: PanelCommand = { ...intent, protocolVersion: PROTOCOL_VERSION };
    this.#port.postMessage(command);
  }

  close(): void {
    this.#closed = true;
    this.#port?.disconnect();
    this.#port = null;
  }
}

/** The tab shown in this panel's window; the tab the user intends to caption. */
export async function getSelectedTabId(): Promise<number | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}
