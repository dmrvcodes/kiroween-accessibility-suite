import { defineConfig } from "wxt";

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
    // Every permission is used by the task-1 vertical slice (see README "Permissions"):
    // - activeTab:  temporary access to the tab the user clicked the toolbar button on; this
    //               invocation is what allows tabCapture for that tab. No host permissions.
    // - tabCapture: obtain a media stream ID for the selected tab's audio.
    // - offscreen:  create the hidden document that owns the MediaStream, AudioContext and socket.
    // - sidePanel:  show the captions UI (WXT also adds it for the sidepanel entrypoint).
    // `storage` is intentionally absent until a task persists data (task 6/11).
    permissions: ["activeTab", "tabCapture", "offscreen", "sidePanel"],
  },
});
