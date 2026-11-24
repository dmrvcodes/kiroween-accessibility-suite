/**
 * Service worker: opens the Reader page from the toolbar button (Task 1).
 *
 * - A toolbar click registers a one-shot open request for the clicked tab and opens
 *   `reader.html?request=<id>` in a new, active tab next to it.
 * - The Reader page asks for its request with `reader.ready`; the reply is `reader.open` (with
 *   the source tab ID) or `reader.open-failed`. Messages are accepted only from this extension's
 *   own pages and are validated before use.
 * No page content is read yet: extraction (and the activeTab/scripting permissions it needs)
 * arrives in Task 3.
 */
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { createOpenRequests } from "../src/background/open-requests";
import { reportError } from "../src/diagnostics";
import { REQUEST_PARAM } from "../src/reader/open-request";

export default defineBackground(() => {
  const extensionOrigin = new URL(browser.runtime.getURL("/")).origin;
  const requests = createOpenRequests(() => crypto.randomUUID());

  browser.action.onClicked.addListener((tab) => {
    const message = requests.register(tab.id ?? null);
    const url = new URL(browser.runtime.getURL("/reader.html"));
    url.searchParams.set(REQUEST_PARAM, message.requestId);
    browser.tabs
      .create({
        url: url.href,
        active: true,
        windowId: tab.windowId,
        index: tab.index + 1,
        ...(tab.id === undefined ? {} : { openerTabId: tab.id }),
      })
      .catch((error: unknown) => reportError("background", error));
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
