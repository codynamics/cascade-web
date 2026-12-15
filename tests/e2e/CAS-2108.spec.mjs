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
  // CAS-2160: ratings below 40% move the strip's percentage live, without leaving the list.
  const before = await page.evaluate(() => parseInt(document.querySelector("#knowsYouStrip b").textContent, 10));
  const after = await page.evaluate(() => {
    let n = 0;
    for (const m of MOVIES) {
      if (mainOtherCombos(m).main !== "Action" || watched.has(m.tmdb_id)) continue;
      watched.add(m.tmdb_id); setOpinion(m.tmdb_id, "enjoyed");
      _oneAgentProfileCache = null; _tasteProfileCache = null;
      render();
      const el = document.querySelector("#knowsYouStrip b");
      if (!el) break;
      if (parseInt(el.textContent, 10) > 0 || ++n > 40) break;
    }
    const el = document.querySelector("#knowsYouStrip b");
    return el ? parseInt(el.textContent, 10) : null;
  });
  expect(after === null || after > before).toBe(true);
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
