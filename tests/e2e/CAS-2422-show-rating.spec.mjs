// CAS-2422: Will never from the show progress menu, rate at any time, rating on the button, "Stopped watching".
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SHOW = { id: "tv:9001", media: "show", tmdb_id: 9001, title: "Fixture Show", year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }],
  score: 80, trailers: [], status: ["included_streaming"] };

async function open(page, rated = []){
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 1 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: [SHOW] }));
  await guestOnboarded(page);
  await page.evaluate(async (rated) => {
    await applyShowsFlag(true);
    const m = MOVIES.find(x => primaryStatus(x) === "included_streaming") || MOVIES[0];
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(x => x && x.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("t", "Test", { medium: "both", handOnly: true, in: [m.tmdb_id, "tv:9001"], rated })];
    watchMoodSel = "t"; saveCascades(); render();
  }, rated);
  await page.waitForSelector('[id="card-tv:9001"]');
}
const menu = page => page.locator('[id="card-tv:9001"] .actions .cpop .cseg');

test("CAS-2422: Will never from the progress menu hides the show; undo restores it", async ({ page }) => {
  await open(page);
  await page.locator('[id="card-tv:9001"] .showprog').click();
  const labels = await menu(page).allInnerTexts();
  expect(labels.map(s => s.trim())).toContain("Will never");
  await menu(page).filter({ hasText: "Will never" }).click();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => showRatings.get("tv:9001"))).toBe("notfor");
  const gone = await page.evaluate(() => { const e = document.querySelector('[id="card-tv:9001"]'); return !e || e.classList.contains("stub"); });
  expect(gone).toBe(true);
  await page.evaluate(() => pickShowRating("tv:9001", "notfor"));
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => showRatings.has("tv:9001"))).toBe(false);
  expect(await page.evaluate(() => !!document.querySelector('[id="card-tv:9001"].card'))).toBe(true);
});

test("CAS-2422: Up to date opens the rating panel; Wow shows on the button; Stopped watching label", async ({ page }) => {
  // CAS-2424: a rated show folds to a stub unless the list holds that verdict, so the list holds Wow to keep the card (and its button) in view
  await open(page, ["wow"]);
  await page.locator('[id="card-tv:9001"] .showprog').click();
  const labels = (await menu(page).allInnerTexts()).map(s => s.trim());
  expect(labels).toContain("Stopped watching");
  expect(labels).not.toContain("Dropped");
  await menu(page).filter({ hasText: "Up to date" }).click();
  await expect(menu(page).filter({ hasText: "Wow" })).toBeVisible();
  await menu(page).filter({ hasText: "Wow" }).click();
  await page.waitForTimeout(600);
  // CAS-2427: the button label is fixed "Watch"; the rating is the verdict symbol and the full state is in the aria-label
  await expect(page.locator('[id="card-tv:9001"] .showprog .clab')).toHaveText("Watch");
  await expect(page.locator('[id="card-tv:9001"] .showprog')).toHaveAttribute("aria-label", /Up to date · Rated Wow!/);
});
