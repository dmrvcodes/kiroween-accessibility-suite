/**
 * Service worker: the Captions session coordinator.
 *
 * - Toolbar click opens the side panel. The click is the user invocation that grants
 *   activeTab, which is what allows `tabCapture.getMediaStreamId` for that tab later.
 * - The side panel connects over a named port, receives state snapshots and sends Start/Stop.
 * - The offscreen document reports transcript, heartbeat and end events.
 * All inbound messages are validated before use.
 */
import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { createChromePorts } from "../src/background/chrome-ports";
import { GATEWAY_STREAM_URL } from "../src/config";
import { reportError } from "../src/diagnostics";
import { parseMessage, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import { isAddressedTo } from "../src/protocol/common";
import {
  PANEL_PORT_NAME,
  offscreenEventSchema,
  panelCommandSchema,
  type PanelEvent,
  type SessionSnapshot,
} from "../src/protocol/runtime-messages";
import { SessionCoordinator } from "../src/session/session-coordinator";

export default defineBackground(() => {
  const panels = new Set<Browser.runtime.Port>();
  const extensionOrigin = new URL(browser.runtime.getURL("/")).origin;

  const send = (port: Browser.runtime.Port, snapshot: SessionSnapshot): void => {
    const message: PanelEvent = { type: "session.snapshot", protocolVersion: PROTOCOL_VERSION, snapshot };
    try {
      port.postMessage(message);
    } catch (error: unknown) {
      // The panel closed between disconnect and this post; drop the port.
      panels.delete(port);
      reportError("background", error);
    }
  };

  const coordinator = new SessionCoordinator(
    createChromePorts((snapshot) => {
      for (const port of panels) send(port, snapshot);
    }),
    GATEWAY_STREAM_URL,
  );

  browser.action.onClicked.addListener((tab) => {
    // sidePanel.open must be called synchronously inside the user gesture.
    browser.sidePanel.open({ windowId: tab.windowId }).catch((error: unknown) => reportError("background", error));
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PANEL_PORT_NAME || port.sender?.id !== browser.runtime.id) {
      port.disconnect();
      return;
    }
    const senderUrl = port.sender.url;
    if (senderUrl === undefined || new URL(senderUrl).origin !== extensionOrigin) {
      port.disconnect();
      return;
    }
    panels.add(port);
    port.onDisconnect.addListener(() => panels.delete(port));
    port.onMessage.addListener((raw: unknown) => {
      const parsed = parseMessage(panelCommandSchema, raw);
      if (!parsed.ok) {
        reportError("background", new Error(`Rejected side panel command (${parsed.rejection}: ${parsed.detail}).`));
        return;
      }
      const command = parsed.value;
      const work = command.type === "session.start" ? coordinator.start(command.tabId) : coordinator.stop(command.sessionId);
      work.catch((error: unknown) => reportError("background", error));
    });
    // A reopened panel immediately shows the live session (C-2).
    send(port, coordinator.getSnapshot());
  });

  browser.runtime.onMessage.addListener((raw: unknown, sender) => {
    if (sender.id !== browser.runtime.id || sender.url === undefined) return;
    if (new URL(sender.url).origin !== extensionOrigin) return;
    const parsed = parseMessage(offscreenEventSchema, raw);
    if (!parsed.ok) {
      // Other extension messages (e.g. commands addressed to the offscreen document) are not ours.
      if (isAddressedTo(raw, "background")) {
        reportError("background", new Error(`Rejected offscreen event (${parsed.rejection}: ${parsed.detail}).`));
      }
      return;
    }
    coordinator.handleOffscreenEvent(parsed.value).catch((error: unknown) => reportError("background", error));
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    coordinator.handleTabRemoved(tabId).catch((error: unknown) => reportError("background", error));
  });
});
