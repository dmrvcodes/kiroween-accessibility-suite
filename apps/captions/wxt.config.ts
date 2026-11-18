import { defineConfig } from "wxt";

export default defineConfig({
  manifest: {
    name: "Captions",
    description: "Live captions and searchable transcripts for selected-tab audio.",
    permissions: ["activeTab", "storage"],
  },
});
