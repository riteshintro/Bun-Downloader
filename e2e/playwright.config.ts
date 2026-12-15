// End-to-end tests of the real app: `bun run e2e` builds it (its own test identity, see app.ts) and drives it.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: "test-results",
  // Real sites and real downloads: minutes, not seconds.
  timeout: 6 * 60_000,
  expect: { timeout: 30_000 },
  // One app, one window: tests run in order, on the same app.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: { actionTimeout: 30_000 },
});
