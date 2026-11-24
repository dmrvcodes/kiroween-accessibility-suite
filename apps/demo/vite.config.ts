import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The Captions extension observes media only on this exact origin (see
 * `apps/captions/src/media/demo-origin.ts`), so the port is fixed and must not fall back.
 */
const DEMO_PORT = 5173;

export default defineConfig({
  build: {
    rolldownOptions: {
      // Two static pages: the Captions lesson video and the Reader article.
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        article: fileURLToPath(new URL("article.html", import.meta.url)),
      },
    },
  },
  server: { host: "127.0.0.1", port: DEMO_PORT, strictPort: true },
  preview: { host: "127.0.0.1", port: DEMO_PORT, strictPort: true },
});
