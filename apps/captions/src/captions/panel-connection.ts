/**
 * Side panel side of the panel <-> service worker port. The panel is a view: it sends intents
 * and renders validated snapshots. If the port drops (service-worker restart), it reconnects
 * the *view* only; it never restarts capture.
 */
import { browser, type Browser } from "wxt/browser";
import { PANEL_PORT_NAME, panelEventSchema, type PanelCommand, type SessionSnapshot } from "../protocol/schemas";
import { reportError } from "../diagnostics";

export class PanelConnection {
  readonly #onSnapshot: (snapshot: SessionSnapshot) => void;
  #port: Browser.runtime.Port | null = null;
  #closed = false;

  constructor(onSnapshot: (snapshot: SessionSnapshot) => void) {
    this.#onSnapshot = onSnapshot;
  }

  open(): void {
    if (this.#closed || this.#port !== null) return;
    const port = browser.runtime.connect({ name: PANEL_PORT_NAME });
    this.#port = port;
    port.onMessage.addListener((raw: unknown) => {
      const parsed = panelEventSchema.safeParse(raw);
      if (!parsed.success) {
        reportError("sidepanel", new Error("Rejected malformed session snapshot."));
        return;
      }
      this.#onSnapshot(parsed.data.snapshot);
    });
    port.onDisconnect.addListener(() => {
      if (this.#port === port) this.#port = null;
      // Reconnecting wakes the service worker and fetches the current snapshot.
      if (!this.#closed) this.open();
    });
  }

  send(command: PanelCommand): void {
    this.open();
    if (this.#port === null) throw new Error("Side panel is not connected to the Captions service worker.");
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
