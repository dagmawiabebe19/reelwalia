import { defineConfig, devices } from "@playwright/test";

/**
 * New-player end-to-end tests. Run against a server with the new player on (the default)
 * and the localhost-only fixture route enabled:
 *   PLAYER_TEST_FIXTURES=1 npm run dev -- -p 3100
 *   npm run test:e2e
 * Chromium projects use installed Google Chrome (Playwright's Chromium has no H.264).
 */
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    launchOptions: {},
  },
  projects: [
    { name: "iphone-se", use: { ...devices["iPhone SE"], browserName: "webkit" } },
    { name: "iphone-15-pro", use: { ...devices["iPhone 15 Pro"], browserName: "webkit" } },
    {
      name: "android",
      use: {
        ...devices["Pixel 7"],
        channel: "chrome",
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
      },
    },
    { name: "tablet", use: { ...devices["iPad Pro 11"], browserName: "webkit" } },
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        viewport: { width: 1440, height: 900 },
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
      },
    },
  ],
});
