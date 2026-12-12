// CAS-2094: a Watch list set to a streaming service shows its name and edit icon only — no service lozenge.
// Not run by CI (only tests/e2e/smoke.spec.mjs is); same convention as cas1248-watch-live-state.spec.mjs.
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing, settleListing } from "./helpers.mjs";

test("a list filtered to Netflix has a chip with the list name only and no .oamsvctag", async ({ page }) => {
  await toShortlist(page, "stream");
  await finishFlow(page);
  await toListing(page);
  await page.evaluate(() => {
    if(!watchMoods.some(m => m && m.v2)) watchMoods = oamMoodDefaultsNow();
    const mood = watchMoods.find(m => m && m.v2);
    mood.name = "Netflix";
    mood.svc = "Netflix";
    watchMoodSel = mood.id;
    render();
  });
  await settleListing(page);

  const chip = page.locator(".moodchip.on");
  await expect(chip).toHaveCount(1);
  await expect(chip.locator(".oamsvctag")).toHaveCount(0);
  expect((await chip.innerText()).trim()).toBe("Netflix");

  // The service filter itself is unchanged: every film the list shows is on Netflix.
  const allNetflix = await page.evaluate(() =>
    watchVisibleRows().rows.every(m => filmIncludedOnService(m, "Netflix")));
  expect(allNetflix, "the list must still show only Netflix films").toBe(true);
});
