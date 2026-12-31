// CAS-2427: every card, movie or show, has the same three fixed buttons: Alert · List · Watch.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SHOW = { id: "tv:9001", media: "show", tmdb_id: 9001, title: "Fixture Show", year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }],
  score: 80, trailers: [], status: ["included_streaming"] };

async function open(page){
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 1 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: [SHOW] }));
  await guestOnboarded(page);
  const movieId = await page.evaluate(async () => {
    await applyShowsFlag(true);
    const m = MOVIES.find(x => primaryStatus(x) === "included_streaming") || MOVIES[0];
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(x => x && x.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("t", "Test", { medium: "both", handOnly: true, in: [m.tmdb_id, "tv:9001"], rated: ["wow"] }),
      mk("t2", "Second", { medium: "both", handOnly: true, in: [m.tmdb_id, "tv:9001"] })];
    watchMoodSel = "t"; saveCascades(); render();
    return m.tmdb_id;
  });
  await page.waitForSelector('[id="card-tv:9001"]');
  return movieId;
}

test("CAS-2427 AC1/AC4: three fixed buttons on a movie and a show; a title in 2 lists shows a List badge of 2", async ({ page }) => {
  const mid = await open(page);
  for (const sel of [`[id="card-${mid}"]`, '[id="card-tv:9001"]']) {
    const btns = page.locator(`${sel} .actions .ctl`);
    await expect(btns).toHaveCount(3);
    const txt = (await btns.allInnerTexts()).map(s => s.trim());
    expect(txt[0].startsWith("Alert")).toBe(true);
    expect(txt[1].startsWith("List")).toBe(true);
    expect(txt[2].startsWith("Watch")).toBe(true);
    await expect(btns.nth(1).locator(".lbadge")).toHaveText("2");
  }
});

test("CAS-2427 AC2/AC3: Watch opens the rating panel on a movie and the progress menu on a show; a Wow show shows the Wow symbol and aria-label", async ({ page }) => {
  const mid = await open(page);
  await page.locator(`[id="card-${mid}"] .actions .ctl.watch`).click();
  await expect(page.locator(`[id="card-${mid}"] .actions .cpop .cseg`).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => closeWatchPanel());
  await page.locator('[id="card-tv:9001"] .showprog').click();
  const labels = (await page.locator('[id="card-tv:9001"] .actions .cpop .cseg').allInnerTexts()).map(s => s.trim());
  expect(labels).toContain("Up to date");
  await page.evaluate(() => { closeWatchPanel(); pickShowRating("tv:9001", "wow"); });
  await page.waitForSelector('[id="card-tv:9001"] .showprog');
  const btn = page.locator('[id="card-tv:9001"] .showprog');
  await expect(btn).toHaveAttribute("aria-label", /Wow/);
  const same = await page.evaluate(() => {
    const b = document.querySelector('[id="card-tv:9001"] .showprog .cic');
    return b.innerHTML.includes("M13.2 2.8");
  });
  expect(same).toBe(true);
});
