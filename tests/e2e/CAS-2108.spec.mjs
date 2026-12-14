// CAS-2108: the Me strip "Cascade knows you N%" shows while overall < 40 and is gone at >= 40.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2108 AC2: Me strip exists under 40%, gone once ratings take it to 40%+", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] })];
    saveCascades();
    watchMoodSel = "me";
    render();
  });
  await expect(page.locator("#knowsYouStrip")).toBeVisible();
  // Rate enough Action films to cover every common Action pair with 3+ ratings.
  await page.evaluate(() => {
    const k = knowsYouCommonPairs(MOVIES).Action;
    const need = new Set(k.map(e => e.key));
    const counts = {};
    MOVIES.forEach(m => {
      const {main, keys} = mainOtherCombos(m);
      if (main !== "Action") return;
      if (keys.some(x => need.has(x.key) && (counts[x.key] || 0) < 3)) {
        keys.forEach(x => { counts[x.key] = (counts[x.key] || 0) + 1; });
        watched.add(m.tmdb_id);
        setOpinion && setOpinion(m.tmdb_id, "enjoyed");
      }
    });
    _oneAgentProfileCache = null; _tasteProfileCache = null;
    render();
  });
  await expect(page.locator("#knowsYouStrip")).toHaveCount(0);
});
