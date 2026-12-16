// CAS-2198: paused Train shows only the banner and the gold card; chip-to-banner gap is 10px. 390x844.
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

test("CAS-2198 AC2: paused Train has no empty-state message", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    const genres = knowsYou().genres.filter(x => x.pct < 40).map(x => x.genre);
    window.tasteRecs = () => genres.map(style => ({ style, keys: [{ key: style + "|X", other: "X", from: 0, to: 1 }] }));
    setWatchMood("train");
  });
  await expect(page.locator("#trainPaused")).toBeVisible();
  await expect(page.locator("#trainBanner")).toBeVisible();
  await expect(page.getByText("No Train Cascade films here right now.")).toHaveCount(0);
});

test("CAS-2198 AC3: the chip-to-banner gap is 10px", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => setWatchMood("train"));
  await expect(page.locator("#trainBanner")).toBeVisible();
  // Layout offsets, not getBoundingClientRect: the chip row/banner can still be mid-transform/transition
  // right after the render, which made the rect gap read 11 (CAS-2217). Poll until the margin settles.
  await expect.poll(() => page.evaluate(() => {
    const row = document.querySelector(".moodrow");
    const b = document.querySelector("#trainBanner");
    return Math.round(b.offsetTop - (row.offsetTop + row.offsetHeight));
  })).toBe(10);
});
