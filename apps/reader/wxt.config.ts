import { defineConfig } from "wxt";

export default defineConfig({
  manifest: {
    name: "Reader",
    description: "Focused reading and text-to-speech for web lessons.",
    permissions: ["activeTab", "scripting", "storage"],
  },
});
