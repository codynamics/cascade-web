// CAS-2149: taste counts only lists that select genres (By genre with genres picked).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2149: Me{Action fav} + Stan{service, no genres}: Taste lists only Action; Horror is in none of your lists; no Horror bar", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: ["Action"] }), mk("stan", "Stan", { svc: ["Stan"] })];
    saveCascades();
    renderAgentsScreen();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  const used = await page.evaluate(() => [...oaUsedGenres()]);
  expect(used).toEqual(["Action"]);
  const main = await page.evaluate(() => document.getElementById("agentsBody").innerHTML.split('id="oaUnused"')[0]);
  expect(main).toContain('data-style="Action"');
  expect(main).not.toContain('data-style="Horror"');
  await expect(page.locator("#agentsBody")).toContainText("Genres in none of your lists");
  await expect(page.locator("#knowsYouCard .kyname", { hasText: "Horror" })).toHaveCount(0);
});
