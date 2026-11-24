/**
 * Demo-page media observer (Task 12, C-9).
 *
 * `registration: "runtime"`: this script is not in the manifest and adds no host permission. The
 * service worker injects it with `scripting.executeScript` only into the captured tab, only when
 * that tab is on a controlled demo origin, under the activeTab grant from the toolbar click.
 * It checks the origin again before connecting.
 */
import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import { reportError } from "../src/diagnostics";
import { isDemoMediaUrl } from "../src/media/demo-origin";
import { runMediaContent } from "../src/media/media-content";
import { MEDIA_PORT_NAME } from "../src/protocol/media-messages";

export default defineContentScript({
  registration: "runtime",
  main() {
    if (!isDemoMediaUrl(window.location.href)) return;
    const port = browser.runtime.connect({ name: MEDIA_PORT_NAME });
    runMediaContent({
      port,
      root: document,
      now: () => Date.now(),
      report: (error) => reportError("media", error),
    });
  },
});
