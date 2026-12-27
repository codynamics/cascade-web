// CAS-2110: Train Cascade chip — present under 40%, absent at 40%+; every card carries a "Teaches Cascade" tag;
// rating a card removes it and the list refills.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page) {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Drama", "Comedy"], favs: [] })];
    saveCascades();
    watchMoodSel = "me";
    render();
  });
}

test("CAS-2110 AC2: chip present under 40%, tagged cards, rating refills, chip gone at 40%+", async ({ page }) => {
  await seed(page);
  await expect(page.locator('.moodchip.train')).toBeVisible();
  await page.evaluate(() => setWatchMood("train"));
  // CAS-2194: the batch is only picked when Train is opened, so read it after opening.
  const info = await page.evaluate(() => {
    const s = trainState();
    return { n: s.items.length, tags: s.items.every(e => /^◎ Teaches Cascade: /.test(e.tag)) };
  });
  expect(info.n).toBeGreaterThan(0);
  expect(info.tags).toBe(true);
  await expect(page.locator("#trainBanner")).toContainText("New movies to rate");   // CAS-2194
  // Rate one train film: it leaves the list. CAS-2194: the batch is frozen, so nothing refills it until 10 are rated.
  const res = await page.evaluate(() => {
    const before = trainState().items;
    const first = before[0].film.tmdb_id;
    watched.add(first); setOpinion(first, "enjoyed");
    _oneAgentProfileCache = null; _tasteProfileCache = null;
    const after = trainState().items;
    return { before: before.length, after: after.length, gone: !after.some(e => e.film.tmdb_id === first) };
  });
  expect(res.gone).toBe(true);
  expect(res.after).toBe(res.before - 1);
  // 40%+: cover every common pair of the on genres with 3+ ratings.
  await page.evaluate(() => {
    const common = knowsYouCommonPairs(MOVIES), counts = {};
    MOVIES.forEach(m => {
      const { main, keys } = mainOtherCombos(m);
      if (!["Action", "Drama", "Comedy"].includes(main)) return;
      const need = new Set((common[main] || []).map(e => e.key));
      if (keys.some(x => need.has(x.key) && (counts[x.key] || 0) < 3)) {
        keys.forEach(x => { counts[x.key] = (counts[x.key] || 0) + 1; });
        watched.add(m.tmdb_id); setOpinion(m.tmdb_id, "enjoyed");
      }
    });
    _oneAgentProfileCache = null; _tasteProfileCache = null;
    render();
  });
  await expect(page.locator('.moodchip.train')).toHaveCount(0);
});
