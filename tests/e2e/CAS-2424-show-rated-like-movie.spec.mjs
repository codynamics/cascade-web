// CAS-2424: a rated show follows the rated-movie path (stub / full card + quiet line, same verdict symbol, undo restores it).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SHOW = { id: "tv:9001", media: "show", tmdb_id: 9001, title: "Fixture Show", year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }],
  score: 80, trailers: [], status: ["included_streaming"] };

async function open(page, rated){
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 1 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: [SHOW] }));
  await guestOnboarded(page);
  return page.evaluate(async (rated) => {
    await applyShowsFlag(true);
    const m = MOVIES.find(x => primaryStatus(x) === "included_streaming") || MOVIES[0];
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(x => x && x.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("t", "Test", { medium: "both", handOnly: true, in: [m.tmdb_id, "tv:9001"], rated })];
    watchMoodSel = "t"; saveCascades(); render();
    return m.tmdb_id;
  }, rated);
}
const state = (page, mid) => page.evaluate((mid) => {
  const one = (id) => { const e = document.querySelector(`[id="card-${id}"]`);
    return !e ? "gone" : e.classList.contains("stub") ? "stub:" + (e.querySelector(".stubwhy") || {}).textContent : "card:" + ((e.querySelector(".oamquiet") || {}).textContent || ""); };
  return { m: one(mid), s: one("tv:9001") };
}, mid);

test("CAS-2424: list holding no rated verdicts — Enjoyed gives movie and show the same result, undo restores both", async ({ page }) => {
  const mid = await open(page, []);
  await page.waitForSelector('[id="card-tv:9001"]');
  await page.evaluate((mid) => { setOpinion(mid, "enjoyed"); pickShowRating("tv:9001", "enjoyed"); }, mid);
  await page.waitForTimeout(600);
  const r = await state(page, mid);
  expect(r.s).toBe(r.m);
  expect(r.s).toBe("stub:Enjoyed");
  await page.evaluate((mid) => { setOpinion(mid, "enjoyed"); pickShowRating("tv:9001", "enjoyed"); }, mid);
  await page.waitForTimeout(600);
  const u = await state(page, mid);
  expect(u.s.startsWith("card:")).toBe(true);
  expect(u.m.startsWith("card:")).toBe(true);
});

test("CAS-2424: list holding Enjoyed — both are full cards with the same quiet line", async ({ page }) => {
  const mid = await open(page, ["enjoyed"]);
  await page.waitForSelector('[id="card-tv:9001"]');
  await page.evaluate((mid) => { setOpinion(mid, "enjoyed"); pickShowRating("tv:9001", "enjoyed"); }, mid);
  await page.waitForTimeout(600);
  const r = await state(page, mid);
  expect(r.s).toBe(r.m);
  expect(r.s).toContain("You rated it Enjoyed");
});

test("CAS-2424: Finished without a rating leaves the show a full card", async ({ page }) => {
  const mid = await open(page, []);
  await page.waitForSelector('[id="card-tv:9001"]');
  await page.evaluate(() => pickShowProgress("tv:9001", "finished"));
  await page.waitForTimeout(400);
  const r = await state(page, mid);
  expect(r.s.startsWith("card:")).toBe(true);
});
