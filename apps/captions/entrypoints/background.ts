/**
 * Service worker: the Captions session coordinator.
 *
 * - Toolbar click opens the side panel. The click is the user invocation that grants
 *   activeTab, which is what allows `tabCapture.getMediaStreamId` for that tab later.
 * - The side panel connects over a named port, receives session and access snapshots and sends
 *   Start/Stop and the access code. The code is exchanged once for a short-lived credential,
 *   which is stored in `storage.session`; neither is ever sent to the panel or logged.
 * - The offscreen document reports transcript, heartbeat and end events.
 * - The transcript archive (Task 11) persists finalized captions and gaps of each session in
 *   Captions' IndexedDB database and answers saved-transcript and bookmark requests.
 * All inbound messages are validated before use.
 */
import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { AccessController } from "../src/access/access-controller";
import type { AccessView } from "../src/access/access-state";
import { exchangeAccessCode } from "../src/access/credential-exchange-client";
import { CredentialStore } from "../src/access/credential-store";
import { createApplicationStorage } from "@accessibility/browser";
import { handleArchiveCommand, isArchiveCommand } from "../src/background/archive-commands";
import { createChromePorts, describeTab } from "../src/background/chrome-ports";
import type { ArchiveView } from "../src/transcript/archive-view";
import { createSessionMarkerStore } from "../src/transcript/session-markers";
import { TranscriptArchive } from "../src/transcript/transcript-archive";
import { CREDENTIAL_EXCHANGE_TIMEOUT_MS, GATEWAY_CREDENTIALS_URL, GATEWAY_STREAM_URL } from "../src/config";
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

  const post = (port: Browser.runtime.Port, message: PanelEvent): void => {
    try {
      port.postMessage(message);
    } catch (error: unknown) {
      // The panel closed between disconnect and this post; drop the port.
      panels.delete(port);
      reportError("background", error);
    }
  };
  const send = (port: Browser.runtime.Port, snapshot: SessionSnapshot): void =>
    post(port, { type: "session.snapshot", protocolVersion: PROTOCOL_VERSION, snapshot });
  const sendAccess = (port: Browser.runtime.Port, access: AccessView): void =>
    post(port, { type: "access.snapshot", protocolVersion: PROTOCOL_VERSION, access });

  const access = new AccessController({
    store: new CredentialStore(browser.storage.session, () => Date.now()),
    exchange: (accessCode) =>
      exchangeAccessCode(
        { url: GATEWAY_CREDENTIALS_URL, fetch: (url, init) => fetch(url, init), timeoutMs: CREDENTIAL_EXCHANGE_TIMEOUT_MS },
        accessCode,
      ),
    publish: (view) => {
      for (const port of panels) sendAccess(port, view);
    },
    report: (error) => reportError("background", error),
  });

  // Local transcript persistence (Task 11): Captions' own IndexedDB database, owned here.
  const storage = createApplicationStorage("kiroween-captions");
  const sendArchive = (port: Browser.runtime.Port, archive: ArchiveView): void =>
    post(port, { type: "archive.snapshot", protocolVersion: PROTOCOL_VERSION, archive });
  const archive = new TranscriptArchive({
    documents: storage.documents,
    bookmarks: storage.bookmarks,
    markers: createSessionMarkerStore(browser.storage.local),
    timers: {
      setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
      clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
    },
    clock: { now: () => new Date() },
    newBookmarkId: () => crypto.randomUUID(),
    describeTab,
    publish: (view) => {
      for (const port of panels) sendArchive(port, view);
    },
    report: (error) => reportError("archive", error),
  });
  // A session left active by a previous service worker becomes "interrupted" (its capture is gone).
  archive.initialize().catch((error: unknown) => reportError("archive", error));

  const coordinator = new SessionCoordinator(
    createChromePorts(
      (snapshot) => {
        for (const port of panels) send(port, snapshot);
      },
      {
        getCredential: () => access.credentialForStream(),
        credentialRejected: () => access.credentialRejected(),
      },
    ),
    GATEWAY_STREAM_URL,
    { sink: archive },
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
      if (isArchiveCommand(command)) {
        // Replies go only to the requesting panel.
        handleArchiveCommand(archive, command).then(
          (reply) => {
            if (panels.has(port)) post(port, reply);
          },
          (error: unknown) => reportError("archive", error),
        );
        return;
      }
      const work =
        command.type === "session.start"
          ? coordinator.start(command.tabId)
          : command.type === "session.stop"
            ? coordinator.stop(command.sessionId)
            : access.submit(command.accessCode);
      work.catch((error: unknown) => reportError("background", error));
    });
    // A reopened panel immediately shows the live session (C-2), access state and saved transcripts.
    send(port, coordinator.getSnapshot());
    sendAccess(port, access.view);
    sendArchive(port, archive.view);
    access.refresh().catch((error: unknown) => reportError("background", error));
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
