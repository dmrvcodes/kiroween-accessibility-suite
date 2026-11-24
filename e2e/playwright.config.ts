import { defineConfig } from "@playwright/test";

/**
 * Browser verification for Captions and Reader (Captions Task 14, Reader Task 9).
 * The tests start the local gateway (fake provider), a TCP proxy in front of it and the demo
 * server themselves, and launch the installed Google Chrome (headed, fresh temporary profile)
 * with both unpacked builds loaded through CDP `Extensions.loadUnpacked`.
 * Build first: `pnpm build` (the tests load `apps/{captions,reader}/.output/chrome-mv3`).
 */
export default defineConfig({
  testDir: "tests",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 6 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: { trace: "off", actionTimeout: 15_000 },
});
