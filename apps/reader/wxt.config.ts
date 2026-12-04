import { defineConfig } from "wxt";

const READER_JUDGE_PUBLIC_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0LunmgwWw1Hx+pJBCuCWsh4S1Hju+IF8Y8uDHSmT3eUh5oDMbOEcIKRT+zRNYJbnrokrMo1OhmgPRt+tQTsRTp+bDbTzZH6K/gWadg17e6ama1B/IaNNyh0YNGjo2jNh0L62ORF1En3KB0PynIi9oWPEOJRQ+K1BnzHahfBYFl12tpujPALl//qSJIx1nHcElR3zr+vthox666ggw1HsO97gnSVIXWhS0MBd4lN7039UJ0uqtFKDM6Gqzk5qC9cX9MjDl9ftAcmvozVjVVQHoMqdKrPveSIvEZfJjGexZzwiC4uM3e9Um1fFj4YEARXBpvxzIQow+YrqjhDlVThRwQIDAQAB";

export default defineConfig({
  manifest: ({ mode }) => {
    const cloudGateway = import.meta.env.WXT_READER_TTS_GATEWAY_URL;
    if (mode === "judge" && !cloudGateway) throw new Error("WXT_READER_TTS_GATEWAY_URL is required for the judge build");
    const gateway = cloudGateway ? new URL(cloudGateway) : null;
    if (gateway !== null && (gateway.protocol !== "https:" || gateway.pathname !== "/")) {
      throw new Error("WXT_READER_TTS_GATEWAY_URL must be an HTTPS origin");
    }
    return {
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
    ...(gateway === null ? {} : { host_permissions: [`${gateway.origin}/*`], key: READER_JUDGE_PUBLIC_KEY }),
    };
  },
});
