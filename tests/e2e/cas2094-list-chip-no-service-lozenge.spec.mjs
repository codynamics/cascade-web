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
    // CAS-2192: the only built-in list is the Cinema releases feed (chip text "Releases", no edit icon, CAS-2107/2174),
    // so add an ordinary list rather than renaming it.
    const mood = {...oamMoodDefaultFields(), id: "cas2192netflix", name: "Netflix", svc: "Netflix"};
    watchMoods.push(mood);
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
