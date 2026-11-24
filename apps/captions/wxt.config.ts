import { defineConfig } from "wxt";
import { GATEWAY_HOST_PERMISSION } from "./src/config";

export default defineConfig({
  manifest: {
    name: "Captions",
    description: "Live captions and searchable transcripts for selected-tab audio.",
    // Toolbar button. Clicking it is the user invocation that opens the side panel and
    // grants activeTab for the current tab, which tabCapture requires.
    // Chrome 116+ lets a tabCapture stream ID obtained in the service worker be consumed by
    // getUserMedia() in the offscreen document (same origin and render process).
    minimum_chrome_version: "116",
    action: { default_title: "Open Captions" },
    // Every permission is used (see README "Permissions"):
    // - activeTab:  temporary access to the tab the user clicked the toolbar button on; this
    //               invocation is what allows tabCapture for that tab.
    // - tabCapture: obtain a media stream ID for the selected tab's audio.
    // - offscreen:  create the hidden document that owns the MediaStream, AudioContext and socket.
    // - sidePanel:  show the captions UI (WXT also adds it for the sidepanel entrypoint).
    // - storage:    keep the short-lived stream credential in storage.session (in memory,
    //               cleared when the browser quits). The access code itself is never stored.
    //               Caption display preferences in storage.local (no transcript text).
    permissions: ["activeTab", "tabCapture", "offscreen", "sidePanel", "storage"],
    // Only the configured gateway origin (src/config.ts), so the service worker can POST the
    // access-code exchange without CORS. The WebSocket stream does not need it.
    host_permissions: [GATEWAY_HOST_PERMISSION],
  },
});
