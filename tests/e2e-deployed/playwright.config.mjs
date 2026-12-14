// CAS-1574: the real-user check runs against a DEPLOYED site (no local server, no fake database), WebKit iPhone 13.
// Kept out of tests/e2e so the push gate's local smoke suite never picks it up.
import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

export default defineConfig({
  testDir: ".",
  testMatch: ["deployed-smoke.spec.mjs", "deployed-areas.spec.mjs"],   // CAS-1711: the areas spec follows the sign-up spec
  fullyParallel: false,
  workers: 1,
  retries: 0,                       // a real sign-up must not be retried: the second try would hit a half-made account
  forbidOnly: !!process.env.CI,
  reporter: [["list"], ["json", { outputFile: path.resolve(process.cwd(), "deployed-smoke-report.json") }]],   // CAS-1711/CAS-1895: per-test results for qa_report --report; Playwright resolves a relative path against the config dir, so pin it to the repo root where the recorder looks
  timeout: 20 * 60_000,             // includes up to 15 minutes waiting for the deploy
  expect: { timeout: 20_000 },
  use: { ...devices["iPhone 13"], trace: "retain-on-failure", screenshot: "off", video: "off", serviceWorkers: "block" },
});
