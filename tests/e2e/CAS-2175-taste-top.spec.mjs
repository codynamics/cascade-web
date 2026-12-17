// CAS-2175: Taste top — knows-you as level + bar, both cards collapsed by default, activity line (CAS-2243), no suggestions card.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openTaste(page, withAdj){
  await guestOnboarded(page);
  await page.evaluate((withAdj) => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Science Fiction", "Comedy"], favs: ["Action"] })];
    saveCascades();
    // CAS-2243: the line counts learned values that moved in the last 7 days (view.adjHist). Seed one rated Action+Drama film and an
    // 8-day-old history entry whose values sit far from today's, so every learned key counts as changed.
    if(withAdj){
      const m = { tmdb_id: -2175900, title: "CAS-2175 combo film", genres: ["Action", "Drama"], status: ["included_streaming"] };
      MOVIES.push(m); setOpinion(m.tmdb_id, "wow");
      invalidateComputeCaches();
      const now = adjLearnedNow(oneAgentCriteria()), old = new Date(); old.setDate(old.getDate() - 8);
      adjHist = [{ d: adjDayISO(old), v: Object.fromEntries(Object.keys(now).map(k => [k, now[k] > 0 ? -50 : 50])) }];
    }
    renderAgentsScreen();
  }, withAdj);
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#knowsYouCard")).toBeVisible();
}

test("CAS-2175: Taste top collapsed by default, opens, no suggestions card", async ({ page }) => {
  await openTaste(page, true);
  expect(await page.evaluate(() => knowsYou().overall)).toBeLessThan(40);
  const ky = page.locator("#knowsYouCard");
  const level = await page.evaluate(() => knowsYou().level);
  await expect(ky).toContainText(level);
  expect(await ky.evaluate(el => [...el.querySelectorAll("*")].some(e => e.children.length === 0 && /\d+%/.test(e.textContent)))).toBe(false);
  await expect(ky.locator(".kyrow")).toHaveCount(0);
  // (b)
  await ky.locator(".kyhdbtn").click();
  expect(await ky.locator(".kyrow").count()).toBeGreaterThan(0);
  await expect(ky.locator(".kyrow").first()).toBeVisible();
  expect(await ky.locator(".kyrow").evaluateAll(els => els.some(e => /%/.test(e.textContent)))).toBe(false);
  expect(await page.evaluate(() => trainAvailable())).toBe(true);
  await expect(ky.locator(".kytrainbtn")).toHaveCount(1);
  // (c)
  const sab = page.locator("#scoreAdjustBox");
  await expect(sab.locator("p.sabbody")).toHaveCount(1);
  await expect(sab.locator(".sabtags")).toHaveCount(0);
  const nAdj = await page.evaluate(() => adjActivity().n);
  expect(nAdj).toBeGreaterThan(0);
  await expect(sab.locator(".sabsug")).toHaveText(`✦ ${nAdj} score adjustment${nAdj === 1 ? "" : "s"} in the last 7 days`);   // CAS-2243
  // (d)
  await sab.locator(".kyhdbtn").click();
  await expect(sab.locator("p.sabbody")).toHaveCount(3);
  await expect(sab.locator(".sabtags")).toHaveCount(0);
  await expect(sab.locator(".sabsug")).toHaveCount(1);
  // (e)
  await expect(page.locator("#agentsBody .tkrec")).toHaveCount(0);
  await expect(page.locator("#agentsBody")).not.toContainText("Apply all");
});

test("CAS-2175: a member with no adjustments in the last 7 days has no activity line", async ({ page }) => {
  await openTaste(page, false);
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveCount(0);
  await page.locator("#scoreAdjustBox .kyhdbtn").click();
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveCount(0);
});
