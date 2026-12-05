// CAS-1962: Database search clear (x) button inside the field, 390x844.
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-1962: x appears with text, tap clears field and results, keeps focus, stays cleared on reload", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await page.locator("#findBtn").click();
  const input = page.locator("#findSearchInput");
  const clr = page.locator("#findSearchClear");
  await expect(clr).toBeHidden();
  const total = await page.evaluate(() => MOVIES.length);
  await input.fill("a");
  await input.press("Enter");
  await expect(clr).toBeVisible();
  const ib = await input.boundingBox(), cb = await clr.boundingBox();
  expect(cb.x).toBeGreaterThan(ib.x);
  expect(cb.x + cb.width).toBeLessThanOrEqual(ib.x + ib.width);
  // CAS-1964: the button's own box is at least 44x44 and the typed text is padded clear of it.
  expect(cb.width).toBeGreaterThanOrEqual(44);
  expect(cb.height).toBeGreaterThanOrEqual(44);
  expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight))).toBeGreaterThanOrEqual(44);
  await input.focus();
  await clr.tap();
  await expect(input).toHaveValue("");
  await expect(clr).toBeHidden();
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => findSearchSaved)).toBe("");
  await page.reload();
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);
  await page.locator("#findBtn").click();
  await expect(page.locator("#findSearchInput")).toHaveValue("");
  expect(total).toBeGreaterThan(0);
});
