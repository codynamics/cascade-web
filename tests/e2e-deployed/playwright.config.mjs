// CAS-1574: the real-user check runs against a DEPLOYED site (no local server, no fake database), WebKit iPhone 13.
// Kept out of tests/e2e so the push gate's local smoke suite never picks it up.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: ["deployed-smoke.spec.mjs", "deployed-areas.spec.mjs"],   // CAS-1711: the areas spec follows the sign-up spec
  fullyParallel: false,
  workers: 1,
  retries: 0,                       // a real sign-up must not be retried: the second try would hit a half-made account
  forbidOnly: !!process.env.CI,
  reporter: [["list"], ["json", { outputFile: "deployed-smoke-report.json" }]],   // CAS-1711: per-test results for qa_report --report
  timeout: 20 * 60_000,             // includes up to 15 minutes waiting for the deploy
  expect: { timeout: 20_000 },
  use: { ...devices["iPhone 13"], trace: "off", screenshot: "off", video: "off", serviceWorkers: "block" },
});
