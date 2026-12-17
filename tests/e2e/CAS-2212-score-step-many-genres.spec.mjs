// CAS-2212: the Introduction's score-adjustments step (CAS-2243: 'Cascade adjusts scores automatically'; CAS-2245: target #scoreAdjustTop, the header + first sentence, not the tall box).
// A member with 13+ genre rows must still get a ring and a bubble fully inside 390x844, and a bubble that covers no header tab.
// CAS-2243: no suggestions any more, so there is one case.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page) {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    const genres = ALL_GENRES.slice(0, 16);
    watchMoods = [rel,
      mk("me", "Me", { styles: genres, favs: genres.slice(0, 2) }),
      mk("partner", "Partner", { styles: genres.slice(0, 8) }),
      mk("family", "Family", { styles: genres.slice(4, 12) })];
    saveCascades();
    watchMoodSel = "me";
    render();
  });
}

for (const once of [true]) {
  test("CAS-2212: score step fits with 13+ genre rows", async ({ page }) => {
    await seed(page);
    await page.locator("#navMenuBtn").click();
    await page.locator("#navMenu .navitem", { hasText: "Tutorials" }).click();
    await page.locator('#tutorialsScreen .tutrow[onclick*="\'watch\'"]').click();
    await expect(page.locator("#tutScrim")).toHaveClass(/open/);
    let found = false;
    const total = await page.evaluate(() => tutSteps.length);
    for (let i = 0; i < total; i++) {
      const isIt = await page.evaluate(() => (tutSteps[tutIdx].sel || []).includes("#scoreAdjustTop"));
      if (isIt) { found = true; break; }
      await page.evaluate(() => tutorialAdvance(1));
      await page.waitForTimeout(300);
    }
    expect(found, "watch tour has the score-adjustments step with target #scoreAdjustTop").toBe(true);
    await expect.poll(() => page.evaluate(() => Number(getComputedStyle(document.getElementById("tutCard")).opacity)), { timeout: 10000 }).toBeGreaterThan(0.99);
    await expect.poll(() => page.evaluate(() => tutBeatBusy), { timeout: 10000 }).toBe(false);
    await page.waitForTimeout(800);
    const g = await page.evaluate(() => {
      const R = e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
      const rows = document.querySelectorAll("#oaList .oarow").length;
      const t = R(document.getElementById("scoreAdjustTop"));
      const hole = document.getElementById("tutHole");
      const tabs = [...document.querySelectorAll("#agentsScreen .oatab, #navWatch, #navTaste, header .tab, #tabs button")].filter(e => e.offsetParent).map(R);
      return { rows, t, ring: R(hole), card: R(document.getElementById("tutCard")), vw: innerWidth, vh: innerHeight, tabs };
    });
    expect(g.rows).toBeGreaterThanOrEqual(13);
    const inside = b => b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= g.vw + 0.5 && b.y + b.h <= g.vh + 0.5;
    const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(inside(g.t), "target inside viewport " + JSON.stringify(g.t)).toBe(true);
    expect(inside(g.ring), "ring inside viewport " + JSON.stringify(g.ring)).toBe(true);
    expect(inside(g.card), "bubble inside viewport").toBe(true);
    expect(overlaps(g.card, g.t), "bubble covers target").toBe(false);
    g.tabs.forEach(tb => expect(overlaps(g.card, tb), "bubble covers a header tab " + JSON.stringify(tb)).toBe(false));
  });
}
