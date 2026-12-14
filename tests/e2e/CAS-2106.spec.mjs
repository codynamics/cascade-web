// CAS-2106: Never — a genre the member will never watch is left out of Cinema releases, alerts and suggestions,
// but Database search still finds it. Using the genre in a list clears its Never.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openTasteWithHorrorUnused(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] })];
    saveCascades();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#oaUnused")).toBeVisible();
  await page.locator("#oaUnused .oaunusedhd").click();
}

test("CAS-2106 AC1: Horror on Never removes every Horror film from Cinema releases", async ({ page }) => {
  await openTasteWithHorrorUnused(page);
  await page.locator('#oaUnused .oanever[data-style="Horror"] .oanvnever').click();
  await expect(page.locator('#oaUnused .oanever[data-style="Horror"] .oanvnever')).toHaveClass(/on/);
  const horrorInReleases = await page.evaluate(() => {
    const rel = watchMoods.find(m => m.id === "releases"), c = oneAgentCriteria();
    return MOVIES.filter(m => (m.genres || []).includes("Horror") && filmInOneAgentMood(m, rel, c)).length;
  });
  expect(horrorInReleases).toBe(0);
});

test("CAS-2106 AC3: switching Horror on in a list clears its Never", async ({ page }) => {
  await openTasteWithHorrorUnused(page);
  await page.locator('#oaUnused .oanever[data-style="Horror"] .oanvnever').click();
  const cleared = await page.evaluate(() => {
    watchMoods = watchMoods.map(m => m.id === "me" ? { ...m, styles: ["Action", "Horror"] } : m);
    genresNeverClearUsed();
    return !genreIsNever("Horror");
  });
  expect(cleared).toBe(true);
});
