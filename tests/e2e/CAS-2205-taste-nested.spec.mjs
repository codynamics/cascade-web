// CAS-2205: Taste — genres nested inside Score adjustments, one panel per opened genre, quieter knows-you card,
// CAS-2243: the Taste dot and the activity line count adjustments, not suggestions.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page) {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Drama", "Comedy"], favs: ["Action"] })];
    saveCascades();
    // CAS-2243: rated sub-genre films + an 8-day-old history entry far from today's values, so every learned key counts as changed.
    let n = 0;
    [["Action", "Thriller"], ["Action", "Adventure"], ["Action", "Crime"], ["Drama", "Romance"], ["Comedy", "Romance"]].forEach(gs => {
      const id = -2205000 - (n++);
      MOVIES.push({ tmdb_id: id, title: `CAS-2205 fixture ${id}`, genres: gs, status: ["included_streaming"] });
      setOpinion(id, "wow");
    });
    invalidateComputeCaches();
    const now = adjLearnedNow(oneAgentCriteria()), old = new Date(); old.setDate(old.getDate() - 8);
    adjHist = [{ d: adjDayISO(old), v: Object.fromEntries(Object.keys(now).map(k => [k, now[k] > 0 ? -50 : 50])) }];
    tasteSeenAdj = "";
    watchMoodSel = "me";
    render();
    if (typeof updateAgentNavDot === "function") updateAgentNavDot();
  });
}

test("CAS-2205: genres nested in Score adjustments, one open panel, adjustment dot and line", async ({ page }) => {
  await seed(page);
  // (a)
  const nAdj = await page.evaluate(() => adjActivity().n);
  expect(nAdj).toBeGreaterThan(0);
  await expect(page.locator('#cascadeLine[data-state="suggest"]')).toHaveCount(0);
  await expect(page.locator("#agentsBtn .oabadge")).toHaveCount(1);
  await expect(page.locator("#agentsBtn .oabadge")).toHaveText("");   // a dot, no digits
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#agentsBtn .oabadge")).toHaveCount(0);    // opening Taste marks the adjustments seen
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveText(`✦ ${nAdj} score adjustment${nAdj === 1 ? "" : "s"} in the last 7 days`);
  // (b)
  await expect(page.locator(".kylevel")).toHaveCount(0);
  await expect(page.locator(".sabtitle")).toHaveCount(0);
  const level = await page.evaluate(() => knowsYouLevel(knowsYou().overall));
  expect(await page.locator(".kyneed").innerText()).toMatch(new RegExp("^" + level + "\\."));
  // (c)
  expect(await page.evaluate(() => document.getElementById("scoreAdjustBox").contains(document.getElementById("oaList")))).toBe(true);
  // (d)
  const closed = await page.locator("#oaList .oarow").first().evaluate(r => { const cs = getComputedStyle(r); return { bw: cs.borderTopWidth, rad: cs.borderTopLeftRadius }; });
  expect(parseFloat(closed.bw)).toBeLessThanOrEqual(1);
  expect(parseFloat(closed.rad)).toBe(0);
  // (e)
  const row = page.locator('#oaList .oarow[data-style="Action"]');
  await row.locator(".oarowleft").click();
  await expect(row).toHaveClass(/oa-open/);
  await expect(row.locator(".oaalertsrow")).toHaveCount(1);
  await expect(row.locator("#oaAdjustSection .oasechdr")).toHaveText("SUB-GENRES");
  await expect(row.locator("#oaAdjustSection .oasugtag")).toHaveCount(0);
  // (f)
  await page.locator("#scoreAdjustBox .kyhdbtn").click();
  await expect(page.locator("#oaList")).toBeVisible();
  await page.locator("#scoreAdjustBox .kyhdbtn").click();
  await expect(page.locator("#oaList")).toBeVisible();
});
