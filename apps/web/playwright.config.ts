import { defineConfig } from "@playwright/test"

/**
 * E2E UI (perilaku nyata di browser terhadap API lokal + dist web).
 * Prasyarat: `pnpm --filter ./backends/api build` dan `pnpm --filter @starter/web exec vite build`.
 * Jalankan: `pnpm --filter @starter/web test:e2e`.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  globalSetup: "./e2e/support/global-setup.ts",
  globalTeardown: "./e2e/support/global-teardown.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    headless: true,
    viewport: { width: 1366, height: 768 },
    screenshot: "only-on-failure",
    trace: "off",
  },
  outputDir: "./e2e/.results",
})
