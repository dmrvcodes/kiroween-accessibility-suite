import { defineConfig } from "wxt";

export default defineConfig({
  manifest: {
    name: "Reader",
    description: "Focused reading and text-to-speech for web lessons.",
    // Toolbar button. Clicking it extracts the current tab and opens the extension-owned Reader
    // page (entrypoints/reader) in a new tab.
    action: { default_title: "Open Reader" },
    // Only what implemented behavior uses (see README "Permissions"):
    // - activeTab: the toolbar click grants temporary access to that one tab, so Reader can read
    //   it without host permissions and only after the user asked.
    // - scripting: injects entrypoints/extract.ts into that tab with scripting.executeScript.
    //   There is no persistent content script and no host permission.
    // - clipboardRead: reads only after the user chooses Paste Captions transcript, so Reader can
    //   import the copied bundle without a browser permission prompt. Chrome warns at install.
    // - no storage permission: documents, bookmarks and preferences use IndexedDB and the page's
    //   localStorage, which need none.
    permissions: ["activeTab", "scripting", "clipboardRead"],
  },
});
