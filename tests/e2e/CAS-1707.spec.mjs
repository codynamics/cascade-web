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

// CAS-1709: QA cases for the age tiles. Each test maps to one case in qa/cases/age-tiles.yaml.
async function toWho(page){
  await freshApp(page);
  await page.evaluate(() => window.oafOpen());
  await page.locator("#oafCta").click();                       // welcome -> who
  await expect(page.locator(".agetile")).toHaveCount(2);
}

test("age tiles: heading and sub-line", async ({ page }) => {
  await toWho(page);
  await expect(page.locator("#oafAgeHd")).toHaveText("How old are you?");
  await expect(page.locator(".whoagesub")).toHaveText("You can change this later in the app.");
});

test("age tiles: Continue is disabled until one tile is chosen", async ({ page }) => {
  await toWho(page);
  await expect(page.locator('.agetile[aria-checked="true"]')).toHaveCount(0);
  await expect(page.locator("#oafCta")).toBeDisabled();
  await page.locator('.agetile[data-val="18plus"]').click();
  await expect(page.locator("#oafCta")).toBeEnabled();
});

test("age tiles: chosen tile reads Selected, the other reads Tap to choose, no rating text", async ({ page }) => {
  await toWho(page);
  const t18 = page.locator('.agetile[data-val="18plus"]'), tU = page.locator('.agetile[data-val="under18"]');
  await expect(t18.locator(".whostat")).toHaveText("Tap to choose");
  await expect(tU.locator(".whostat")).toHaveText("Tap to choose");
  await t18.click();
  await expect(t18.locator(".whostat")).toHaveText("✓ Selected");
  await expect(tU.locator(".whostat")).toHaveText("Tap to choose");
  // tile text is the label and status only - no rating names
  await expect(t18).toHaveText(/^\s*18 or over\s*✓ Selected\s*$/);
  await expect(tU).toHaveText(/^\s*Under 18\s*Tap to choose\s*$/);
  for(const t of [t18, tU]) expect(await t.innerText()).not.toMatch(/\b(PG|MA 15\+|R 18\+|rated|rating)\b/i);
});

test("age tiles: no under-13 option and no age gate", async ({ page }) => {
  await toWho(page);
  await expect(page.locator(".agetile")).toHaveCount(2);
  expect(await page.locator("#oafInner").innerText()).not.toMatch(/under\s*13|13\s*or\s*under|date of birth|birthday|confirm your age/i);
  await expect(page.locator("#oafInner input")).toHaveCount(0);
  await page.locator('.agetile[data-val="under18"]').click();
  await expect(page.locator("#oafCta")).toBeEnabled();         // chosen age passes straight through, no gate
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafInner .osh")).not.toHaveText("Who watches movies with you?");
});
