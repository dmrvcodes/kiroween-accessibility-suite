import { defineConfig } from "wxt";

export default defineConfig({
  manifest: {
    name: "Reader",
    description: "Focused reading and text-to-speech for web lessons.",
    // Toolbar button. Clicking it opens the extension-owned Reader page (entrypoints/reader)
    // in a new tab; tabs.create and runtime messaging need no permission.
    action: { default_title: "Open Reader" },
    // No permissions yet (see README "Permissions"). Each is added by the task whose behavior
    // uses it, so the manifest never asks for more than the build does:
    // - activeTab + scripting: Reader Task 3, to inject extraction into the clicked tab only
    //   after the toolbar click, without host permissions.
    // - storage (if needed): Reader Task 4/7, if preferences use chrome.storage; documents,
    //   bookmarks and preferences in IndexedDB need no permission.
    permissions: [],
  },
});
