import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { testEnvironment } from "./tests/e2e/environment";

const env = testEnvironment();

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: "./tests/e2e/global-setup.ts",
  reporter: [
    ["./tests/e2e/redacting-reporter.ts"],
    ["list"],
    [
      "html",
      { outputFolder: process.env.E2E_REPORT_DIR || "output/playwright/report", open: "never" },
    ],
  ],
  outputDir: "test-results",
  use: {
    baseURL: env.APP_ORIGIN,
    locale: "fa-IR",
    timezoneId: "Asia/Tehran",
    // Traces can retain credentials submitted in the login flow.
    trace: "off",
    // OTP fields can contain a live code on failure; attach only explicit safe screenshots.
    screenshot: "off",
    video: "off",
    ...(existsSync("/usr/bin/google-chrome") ? { channel: "chrome" } : {}),
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } },
    },
    { name: "mobile360", use: { ...devices["Pixel 5"], viewport: { width: 360, height: 800 } } },
  ],
  webServer: {
    command: `npm run dev -- --port ${env.E2E_PORT}`,
    url: env.APP_ORIGIN,
    env: env as Record<string, string>,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
