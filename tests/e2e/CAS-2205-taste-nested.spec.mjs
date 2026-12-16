// CAS-2205: Taste — genres nested inside Score adjustments, one panel per opened genre, quieter knows-you card,
// suggestion counts are genres everywhere.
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
    const k = (s, o) => ({ key: s + "|" + o, other: o, from: 0, to: -5 });
    window.tasteRecs = () => [
      { style: "Action", keys: [k("Action", "Thriller"), k("Action", "Adventure"), k("Action", "Crime")] },
      { style: "Drama", keys: [k("Drama", "Romance")] },
      { style: "Comedy", keys: [k("Comedy", "Romance")] },
    ];
    watchMoodSel = "me";
    render();
    if (typeof updateAgentNavDot === "function") updateAgentNavDot();
  });
}

test("CAS-2205: genres nested in Score adjustments, one open panel, genre counts everywhere", async ({ page }) => {
  await seed(page);
  // (a)
  await expect(page.locator("#cascadeLine .clt")).toContainText("Suggestions in 3 genres");
  await expect(page.locator("#agentsBtn .oabadge")).toHaveText("3");
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveText("✦ Suggestions in 3 genres — marked in gold below.");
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
  await expect(row.locator("#oaAdjustSection .oasugtag")).toHaveText("✦ 3 to review");
  // (f)
  await page.locator("#scoreAdjustBox .kyhdbtn").click();
  await expect(page.locator("#oaList")).toBeVisible();
  await page.locator("#scoreAdjustBox .kyhdbtn").click();
  await expect(page.locator("#oaList")).toBeVisible();
});
