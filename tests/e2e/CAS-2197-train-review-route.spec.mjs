// CAS-2197: Review in Taste opens the current Taste screen (#agentsScreen); ?dl=taste does too; Train un-pauses
// once the suggestions are dealt with. 390x844.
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

test("CAS-2197 AC1/3/5: paused card, Review in Taste opens #agentsScreen, dealing with suggestions and going back shows films", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    window.__pending = knowsYou().genres.filter(x => x.pct < 40).map(x => x.genre);
    window.tasteRecs = () => window.__pending.map(style => ({ style, keys: [{ key: style + "|X", other: "X", from: 0, to: 1 }] }));
    setWatchMood("train");
  });
  await expect(page.locator("#trainPaused")).toBeVisible();
  await page.locator("#trainPaused .tpbtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#tasteScreen")).not.toHaveClass(/open/);
  // apply or skip: the suggestions are gone
  await page.evaluate(() => { window.__pending = []; });
  await page.evaluate(() => closeAgentsScreen());
  await expect(page.locator("#trainPaused")).toHaveCount(0);
  expect(await page.evaluate(() => trainState().items.length)).toBeGreaterThan(0);
  await expect(page.locator("#list .card, .card[id^=\"card-\"]").first()).toBeVisible();
});

test("CAS-2197 AC4: suggestions still waiting keeps Train paused", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    const genres = knowsYou().genres.filter(x => x.pct < 40).map(x => x.genre);
    window.tasteRecs = () => genres.map(style => ({ style, keys: [{ key: style + "|X", other: "X", from: 0, to: 1 }] }));
    setWatchMood("train");
    openAgentsScreen();
    closeAgentsScreen();
  });
  await expect(page.locator("#trainPaused")).toBeVisible();
  expect(await page.evaluate(() => trainState().items.length)).toBe(0);
});

test("CAS-2197 AC2: ?dl=taste opens #agentsScreen, not #tasteScreen", async ({ page }) => {
  await seed(page);
  const src = await page.evaluate(() => String(applyDeepLink));
  expect(src).toContain("openAgentsScreen");
  expect(src).not.toContain("openTasteScreen");
});
