// CAS-2147: Taste tagline, Score adjustments box, "Genre, Sub-genre" row titles.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seedAndOpenTaste(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    ALL_GENRES.forEach(g => { oneAgentCriteria().styles[g] = { ...(oneAgentCriteria().styles[g] || {}), bar: 0, al: { cinema: false, rent: false, stream: false } }; });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Science Fiction", "Comedy"], favs: ["Action", "Science Fiction"] }),
      mk("partner", "Partner", { styles: ["Romance"] })];
    let n = 0;
    [["Comedy", 2], ["Romance", 1]].forEach(([g, k]) => {
      for(let i = 0; i < k; i++){
        const id = -2147000 - (n++);
        MOVIES.push({ tmdb_id: id, title: `CAS-2147 fixture ${id}`, genres: [g], status: ["included_streaming"] });
        setOpinion(id, "enjoyed");
      }
    });
    // CAS-2243: no suggestions any more; rated sub-genres give the opened genre titled rows.
    ["Action", "Science Fiction"].forEach(g => ["Drama", "Comedy", "Thriller"].forEach(o => {
      const id = -2147000 - (n++);
      MOVIES.push({ tmdb_id: id, title: `CAS-2147 fixture ${id}`, genres: [g, o], status: ["included_streaming"] });
      setOpinion(id, "enjoyed");
    }));
    saveCascades();
    invalidateComputeCaches();
    renderAgentsScreen();
  });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#oaList .oarow").first()).toBeVisible();
}

test("CAS-2147: tagline, Score adjustments box order, opened genre titles", async ({ page }) => {
  await seedAndOpenTaste(page);
  await expect(page.locator("#agentsBody .agstag")).toHaveText("Personalised movie ratings");
  const order = await page.evaluate(() => [...document.querySelectorAll("#agentsBody > *")].map(e => e.id || e.className));
  const i = order.indexOf("knowsYouCard"), j = order.indexOf("scoreAdjustBox");
  expect(i).toBeGreaterThanOrEqual(0);
  expect(j).toBe(i + 1);
  await expect(page.locator("#scoreAdjustBox")).toContainText("SCORE ADJUSTMENTS".toLowerCase(), { ignoreCase: true });
  // CAS-2175: collapsed by default, no example chips.
  await expect(page.locator("#scoreAdjustBox .sabtags")).toHaveCount(0);
  await expect(page.locator("#scoreAdjustBox .sabbody")).toHaveCount(1);
  await page.locator('#oaList .oarow[data-style="Action"] .oarowleft').click();
  await expect(page.locator("#oaAdjustSection .oasechdr", { hasText: "SUB-GENRES" })).toBeVisible();
  const titles = await page.locator("#oaAdjustSection .oactitle").evaluateAll(els => els.map(e => e.childNodes[0].textContent.trim()));
  expect(titles.length).toBeGreaterThan(0);
  titles.forEach(t => expect(t).toMatch(/^[A-Z][\w-]*, /));
});
