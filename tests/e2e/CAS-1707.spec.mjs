// CAS-1707: the who step's age question is two radio tiles (18 or over / Under 18) built like the who tiles.
import { test, expect } from "@playwright/test";
import { freshApp } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("who step age tiles", async ({ page }) => {
  await freshApp(page);
  await page.evaluate(() => window.oafOpen());
  await page.locator("#oafCta").click();                       // welcome -> who
  const tiles = page.locator(".agetile");
  await expect(tiles).toHaveCount(2);
  await expect(tiles.nth(0)).toContainText("Under 18");       // CAS-1754: Under 18 is on the left
  await expect(tiles.nth(1)).toContainText("18 or over");
  await expect(page.locator(".whopill")).toHaveCount(0);
  await expect(page.locator('.agetile[aria-checked="true"]')).toHaveCount(0);
  await expect(page.locator('[role="radiogroup"] .agetile')).toHaveCount(2);

  await page.locator('.agetile[data-val="18plus"]').click();
  expect(await page.evaluate(() => oafState.age)).toBe("18plus");
  await expect(page.locator('.agetile[data-val="18plus"]')).toHaveAttribute("aria-checked", "true");

  // AC3: same cyan as My partner's "✓ Added"
  await page.locator('.whotile[data-who="partner"]').click();
  const col = sel => page.locator(sel).evaluate(e => getComputedStyle(e).color);
  expect(await col('.agetile[data-val="18plus"] .whostat')).toBe(await col('.whotile[data-who="partner"] .whostat'));

  // AC4: one line
  const sub = page.locator(".whoagesub");
  await expect(sub).toHaveText("You can change this later in the app.");
  const ratio = await sub.evaluate(e => { const cs = getComputedStyle(e); return e.getBoundingClientRect().height / parseFloat(cs.lineHeight); });
  expect(ratio).toBeLessThanOrEqual(1.5);

  await page.locator('.agetile[data-val="under18"]').click();
  expect(await page.evaluate(() => oafState.age)).toBe("under18");
  await expect(page.locator('.agetile[data-val="18plus"]')).toHaveAttribute("aria-checked", "false");
  await expect(page.locator('.agetile[data-val="under18"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('.whotile[data-who="children"]')).toHaveAttribute("aria-disabled", "true");
});
