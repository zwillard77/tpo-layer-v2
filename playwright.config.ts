/**
 * Browser walk-through tests (npm run test:e2e): use the app the way a broker or processor would.
 * Starts the app on port 3100 against the mocks, then drives a real browser.
 * First time on a new computer: npx playwright install chromium
 * Or use an installed Google Chrome instead: E2E_CHANNEL=chrome npm run test:e2e
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) } }],
  webServer: {
    command: "npx next dev --port 3100",
    url: "http://localhost:3100",
    reuseExistingServer: true,
    timeout: 180_000,
    env: { LOS_PROVIDER: "mock", ENCOMPASS_CONNECTOR: "mock" },
  },
});
