// CAS-2108: the Cascade line (CAS-2196; was the Me strip) shows while overall < 40 and is gone at >= 40.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2108 AC2: Cascade line exists under 40%, gone once ratings take it to 40%+", async ({ page }) => {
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
  await expect(page.locator("#cascadeLine")).toBeVisible();
  // CAS-2404 moved the line above the lists row (CAS-2171's own-row gap rule still holds): it sits above the chips with
  // a gap of >= 8px between it and the chips, and the stage boxes keep their own gap below the chips.
  const gaps = await page.evaluate(() => {
    const r = s => { const e = document.querySelector(s); return e && e.getBoundingClientRect(); };
    const chips = r(".moodrow"), strip = r("#cascadeLine");
    return { between: chips.top - strip.bottom, above: chips.top - strip.top };
  });
  expect(gaps.above).toBeGreaterThan(0);
  expect(gaps.between).toBeGreaterThanOrEqual(8);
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
  await expect(page.locator("#cascadeLine")).toHaveCount(0);
});
