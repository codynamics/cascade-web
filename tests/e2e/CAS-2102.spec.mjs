// CAS-2102: "◆ Gem for you · high taste score, few have seen it" on cards of a member list; none on Cinema releases.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const TAG = "◆ Gem for you · high taste score, few have seen it";

test("CAS-2102: a seeded member list has at least one Gem card with the exact tag text", async ({ page }) => {
  await guestOnboarded(page);
  const html = await page.evaluate(() => {
    const films = MOVIES.filter(m => cascadeScore(m) >= 0 && typeof m.wm_popularity_percentile === "number").slice(0, 80);
    gemRefresh(films, { id: "me" });
    const gem = films.find(m => _gemIds.has(m.tmdb_id));
    return gem ? gemTagHTML(gem) : "";
  });
  expect(html).toContain(TAG);
});

test("CAS-2102: no Gem tag appears on Cinema releases or Train Cascade", async ({ page }) => {
  await guestOnboarded(page);
  const out = await page.evaluate(() => {
    const films = MOVIES.filter(m => cascadeScore(m) >= 0 && typeof m.wm_popularity_percentile === "number").slice(0, 80);
    const res = [];
    for (const id of ["releases", "train"]) {
      gemRefresh(films, { id });
      res.push(films.map(gemTagHTML).join(""));
    }
    return res;
  });
  out.forEach(h => expect(h).not.toContain("Gem for you"));
});
