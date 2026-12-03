// CAS-1916 / SVC-003: #languagesScreen opens from Settings and the choice applies to the listing.
// Guest-mode and network-free. Opened the way a person does (Menu -> Settings -> Languages); the choice is made by
// tapping a language chip, and "applies to the listing" is read off the same predicate the listing uses (passesTasteBase).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("SVC-003: Languages opens from Settings; picking one language admits it and drops the others", async ({ page }) => {
  await guestOnboarded(page);
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Settings" }).click();
  await page.locator("#settingsScreen .urow", { hasText: "Languages" }).click();
  await expect(page.locator("#languagesScreen")).toHaveClass(/open/);
  await expect(page.locator("#languagesScreen .osh")).toHaveText("Languages");

  // Clear everything, then choose the first chip shown.
  await page.locator("#languagesScreen .tbq .q", { hasText: "Clear" }).click();
  await expect(page.locator("#langCount")).toContainText("0 of");
  const chip = page.locator("#langChips .chip.gen").first();
  await chip.click();
  await expect(page.locator("#langChips .chip.gen.on")).toHaveCount(1);
  await expect(page.locator("#langCount")).toContainText("1 of");

  // The choice applies: a film in the chosen language passes the listing's language gate, one in another does not.
  const r = await page.evaluate(() => {
    const on = [...tbLangSet()];
    const other = LANG_OPTS.find(c => !on.includes(c));
    return {
      on,
      chosenPasses: passesTasteBase({ language: on[0] }),
      otherFails: passesTasteBase({ language: other }) === false,
    };
  });
  expect(r.on.length).toBe(1);
  expect(r.chosenPasses).toBe(true);
  expect(r.otherFails).toBe(true);

  // Back returns to Settings.
  await page.locator("#languagesScreen .osback").click();
  await expect(page.locator("#languagesScreen")).not.toHaveClass(/open/);
  await expect(page.locator("#settingsScreen")).toHaveClass(/open/);
});
