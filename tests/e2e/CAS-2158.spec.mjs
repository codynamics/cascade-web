// CAS-2158: the splash tagline is centred in its container.
import { test, expect } from "@playwright/test";
import { freshApp } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2158 AC1: .splashsub centre is within 1px of its container centre at 390x844", async ({ page }) => {
  await freshApp(page);
  await page.waitForFunction(() => document.querySelector(".splashsub"));
  const d = await page.evaluate(() => {
    const el = document.querySelector(".splashsub");
    const a = el.getBoundingClientRect(), b = el.parentElement.getBoundingClientRect();
    return Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2);
  });
  expect(d).toBeLessThanOrEqual(1);
});
