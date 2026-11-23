import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Primitive tests render real React DOM and run axe-core, which need a DOM implementation.
    environment: "jsdom",
  },
});
