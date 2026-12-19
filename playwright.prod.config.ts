import { defineConfig } from "@playwright/test";

// Production checklist only (tests/prod). Not used by CI.
export default defineConfig({
  testDir: "tests/prod",
  timeout: 30 * 60_000,
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  retries: 0,
  outputDir: "test-results-prod",
  use: { baseURL: "https://calvy.io", browserName: "chromium", viewport: { width: 1440, height: 900 } },
});
