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
 * - The media bridge (Task 12) injects the demo-page observer into the captured tab only when it
 *   is on a controlled demo origin, routes its reports to the coordinator and performs the panel's
 *   source navigation requests.
 * - Export to Reader (Task 13) is built here from the archive's document, after pending
 *   finalized captions are written; the panel receives the validated JSON and saves the file.
 * - Gateway wake (Task 15.c): Unlock and Start first wait for `GET /health` while a sleeping
 *   hosted gateway starts, and each side-panel connection sends one rate-limited pre-warm probe.
 * All inbound messages are validated before use.
 */
import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { AccessController } from "../src/access/access-controller";
import type { AccessView } from "../src/access/access-state";
import { exchangeAccessCode } from "../src/access/credential-exchange-client";
import { CredentialStore } from "../src/access/credential-store";
import { createApplicationStorage } from "@accessibility/browser";
import { handleArchiveCommand, handleExportCommand, isArchiveCommand } from "../src/background/archive-commands";
import { createChromePorts, describeTab } from "../src/background/chrome-ports";
import { MediaBridge } from "../src/background/media-bridge";
import { MEDIA_PORT_NAME } from "../src/protocol/media-messages";
import type { ArchiveView } from "../src/transcript/archive-view";
import { createSessionMarkerStore } from "../src/transcript/session-markers";
import { TranscriptArchive } from "../src/transcript/transcript-archive";
import {
  createAbortableSleep,
  createPrewarm,
  probeHealth,
  waitForGateway,
  type GatewayWaitResult,
  type HealthFetch,
} from "../src/access/gateway-wake";
import {
  CREDENTIAL_EXCHANGE_TIMEOUT_MS,
  CAPTIONS_PUBLIC_DEMO,
  GATEWAY_CREDENTIALS_URL,
  GATEWAY_HEALTH_URL,
  GATEWAY_PREWARM_MIN_INTERVAL_MS,
  GATEWAY_PREWARM_TIMEOUT_MS,
  GATEWAY_STREAM_URL,
  GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS,
  GATEWAY_WAKE_BUDGET_MS,
  GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS,
  GATEWAY_WAKE_RETRY_DELAY_MS,
} from "../src/config";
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

  const timers = {
    setTimeout: (callback: () => void, delayMs: number): unknown => globalThis.setTimeout(callback, delayMs),
    clearTimeout: (handle: unknown): void => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  };

  // Gateway wake loop (Task 15.c): Unlock and Start wait here while a sleeping hosted gateway
  // starts. Health bodies are never logged; only callback failures reach diagnostics.
  const fetchHealth: HealthFetch = (url, init) => fetch(url, init);
  const sleep = createAbortableSleep(timers);
  const waitForCaptionService = (onWaking: () => void, signal?: AbortSignal): Promise<GatewayWaitResult> =>
    waitForGateway({
      probe: (timeoutMs, probeSignal) => probeHealth(fetchHealth, GATEWAY_HEALTH_URL, timeoutMs, probeSignal),
      now: () => Date.now(),
      sleep,
      // An extension API call resets the service worker's idle timer during a long wake.
      keepAlive: async () => {
        await browser.runtime.getPlatformInfo();
      },
      onWaking,
      signal,
      firstTimeoutMs: GATEWAY_WAKE_FIRST_PROBE_TIMEOUT_MS,
      attemptTimeoutMs: GATEWAY_WAKE_ATTEMPT_TIMEOUT_MS,
      retryDelayMs: GATEWAY_WAKE_RETRY_DELAY_MS,
      budgetMs: GATEWAY_WAKE_BUDGET_MS,
      report: (error) => reportError("gateway-wake", error),
    });
  // One non-blocking probe when a side panel connects, so a sleeping service starts waking early.
  const prewarm = createPrewarm({
    probe: () => probeHealth(fetchHealth, GATEWAY_HEALTH_URL, GATEWAY_PREWARM_TIMEOUT_MS),
    now: () => Date.now(),
    minIntervalMs: GATEWAY_PREWARM_MIN_INTERVAL_MS,
    report: (error) => reportError("gateway-wake", error),
  });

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
    ensureGateway: async (onWaking) => (await waitForCaptionService(onWaking)).ok,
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

  const media = new MediaBridge({
    describeTab,
    inject: async (tabId) => {
      // Runtime-registered content script (no manifest entry, no host permission); allowed by
      // `scripting` plus the activeTab grant for the captured tab.
      await browser.scripting.executeScript({ target: { tabId }, files: ["/content-scripts/media-observer.js"] });
    },
    now: () => Date.now(),
    timers,
    report: (error) => reportError("media", error),
  });
  const coordinator = new SessionCoordinator(
    createChromePorts(
      (snapshot) => {
        for (const port of panels) send(port, snapshot);
      },
      {
        getCredential: () => access.credentialForStream(),
        credentialRejected: () => access.credentialRejected(),
      },
      (onWaking, signal) => waitForCaptionService(onWaking, signal),
    ),
    GATEWAY_STREAM_URL,
    { sink: archive, media },
  );
  media.bind(coordinator);

  browser.action.onClicked.addListener((tab) => {
    // sidePanel.open must be called synchronously inside the user gesture.
    browser.sidePanel.open({ windowId: tab.windowId }).catch((error: unknown) => reportError("background", error));
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === MEDIA_PORT_NAME && port.sender?.id === browser.runtime.id) {
      // The demo-page observer; the bridge accepts it only from the captured demo tab.
      media.acceptPort(port, { tabId: port.sender.tab?.id, url: port.sender.url });
      return;
    }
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
      if (command.type === "panel.initialize") {
        // The panel requests snapshots only after its listener is attached. Access refresh may
        // read session storage, so send its result directly even when the view did not change.
        send(port, coordinator.getSnapshot());
        sendArchive(port, archive.view);
        access.refresh().then(
          (view) => {
            if (panels.has(port)) sendAccess(port, view);
          },
          (error: unknown) => reportError("background", error),
        );
        // Pre-warm (Task 15.c): only when a panel view opens, at most one GET /health per minute,
        // result ignored, never awaited. A `reconnect` after Chrome stopped this idle worker must
        // not pre-warm: that would repeat every ~30 s and keep a sleeping gateway awake.
        if (command.reason === "open") prewarm();
        return;
      }
      if (command.type === "media.navigate") {
        // The reply goes only to the requesting panel; focus handling stays in the panel.
        coordinator.navigateToBlock(command.sessionId, command.blockId).then(
          (outcome) => {
            if (panels.has(port)) {
              post(port, {
                type: "media.navigation",
                protocolVersion: PROTOCOL_VERSION,
                requestId: command.requestId,
                blockId: command.blockId,
                outcome,
              });
            }
          },
          (error: unknown) => reportError("media", error),
        );
        return;
      }
      if (command.type === "export.create") {
        // Export to Reader (Task 13): built here from the archive's document; reply to this panel only.
        handleExportCommand(archive, command).then(
          (reply) => {
            if (panels.has(port)) post(port, reply);
          },
          (error: unknown) => reportError("archive", error),
        );
        return;
      }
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
          ? (async () => {
              if (CAPTIONS_PUBLIC_DEMO && (await access.credentialForStream()) === null) {
                await access.submit("public-demo");
                if ((await access.credentialForStream()) === null) return;
              }
              await coordinator.start(command.tabId);
            })()
          : command.type === "session.stop"
            ? coordinator.stop(command.sessionId)
            : access.submit(command.accessCode);
      work.catch((error: unknown) => reportError("background", error));
    });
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
