// CAS-2290: Taste lists only rated/set sub-genres (the rest behind "Show the others"); a 1-rating row reads "1 rating — needs 2" with its 0 box lit.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

test("CAS-2290: Western shows its 2 rated pairs + Show the others (6); a 1-rating row needs 2", async ({ page }) => {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Western"], favs: ["Western"] })];
    // Only the fixture Western films, so the unrated count is exactly 6 whatever the real catalogue holds.
    for (let i = MOVIES.length - 1; i >= 0; i--) if ((MOVIES[i].genres || [])[0] === "Western") MOVIES.splice(i, 1);
    let n = 0;
    const add = (other, rated) => {
      const id = -2290000 - (n++);
      MOVIES.push({ tmdb_id: id, title: `CAS-2290 fixture ${id}`, genres: ["Western", other], status: ["included_streaming"] });
      if (rated) setOpinion(id, "enjoyed");
    };
    add("Drama", true); add("Drama", true);     // 2 ratings
    add("Crime", true);                         // 1 rating
    ["Comedy", "Romance", "Horror", "Thriller", "Adventure", "Mystery"].forEach(g => add(g, false));
    saveCascades();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  const row = page.locator('#oaList .oarow[data-style="Western"]');
  await row.locator(".oarowleft").click();
  await expect(row).toHaveClass(/oa-open/);
  const rows = row.locator(".oacrow");
  await expect(rows).toHaveCount(2);
  const showAll = row.locator(".oacshowall");
  await expect(showAll).toHaveText("Show the others (6)");
  const crime = row.locator('.oacrow[data-key="Western|Crime"]');
  await expect(crime).toContainText("1 rating — needs 2");
  await expect(crime.locator(".oacstep.on")).toHaveText("0");
  await showAll.click();
  await expect(row.locator(".oacrow")).toHaveCount(8);
});
