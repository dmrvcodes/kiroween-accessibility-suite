/**
 * Service worker: extracts the clicked tab and opens the Reader page (Tasks 1 and 3).
 *
 * - A toolbar click grants temporary access to that tab (activeTab). The service worker injects
 *   `extract.js` into its main frame with `scripting.executeScript`, validates the result and
 *   builds shared documents (src/background/extract-tab.ts). Unsupported pages and failures
 *   become typed errors that the Reader page shows with guidance.
 * - It then registers a one-shot open request holding that outcome and opens
 *   `reader.html?request=<id>` in a new, active tab next to the clicked one.
 * - The Reader page asks for its request with `reader.ready`; the reply is `reader.open` (with
 *   the content) or `reader.open-failed`. Messages are accepted only from this extension's own
 *   pages and are validated before use.
 */
import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { extractTab } from "../src/background/extract-tab";
import { createOpenRequests } from "../src/background/open-requests";
import { reportError } from "../src/diagnostics";
import { REQUEST_PARAM } from "../src/reader/open-request";

export default defineBackground(() => {
  const extensionOrigin = new URL(browser.runtime.getURL("/")).origin;
  const requests = createOpenRequests(() => crypto.randomUUID());

  async function openReader(tab: Browser.tabs.Tab): Promise<void> {
    const content = await extractTab(tab, {
      runExtraction: async (tabId) => {
        const [main] = await browser.scripting.executeScript({ target: { tabId }, files: ["/extract.js"] });
        return main?.result;
      },
      newDocumentId: () => crypto.randomUUID(),
      clock: { now: () => new Date() },
      report: (error) => reportError("extraction", error),
    });
    const message = requests.register(tab.id ?? null, content);
    const url = new URL(browser.runtime.getURL("/reader.html"));
    url.searchParams.set(REQUEST_PARAM, message.requestId);
    await browser.tabs.create({
      url: url.href,
      active: true,
      windowId: tab.windowId,
      index: tab.index + 1,
      ...(tab.id === undefined ? {} : { openerTabId: tab.id }),
    });
  }

  browser.action.onClicked.addListener((tab) => {
    openReader(tab).catch((error: unknown) => reportError("background", error));
  });

  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || sender.url === undefined) return;
    if (new URL(sender.url).origin !== extensionOrigin) return;
    const answer = requests.answer(raw);
    if (answer.kind === "ignored") return;
    if (answer.kind === "rejected") {
      // No reply: the page reports that the background did not respond.
      reportError("background", new Error(`Rejected Reader message (${answer.rejection}).`));
      return;
    }
    sendResponse(answer.reply);
  });
});
