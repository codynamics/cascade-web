// CAS-2256: the level bar on the "Cascade learned more about you" card stays inside the card (CAS-2248 made
// ".cline .kylvbar" 100% wide for the Train line, which overflowed the card's non-wrapping .cnr row).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

const LEARNED = { "Action|Adventure": 8, "Action|Thriller": -6, "Action|Crime": 12 };
const LEVELS = [["Just getting to know you", 5], ["Getting to know you", 47], ["Knows you fairly well", 60], ["Knows you well", 80]];

async function setup(page, level, overall) {
  await guestOnboarded(page);
  await page.evaluate(([LEARNED, level, overall]) => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] })];
    window.oneAgentProfile = () => ({ baseline: 0, pairs: Object.fromEntries(Object.keys(LEARNED).map(k => [k, { primary: k.split("|")[0], other: k.split("|")[1], sum: 1, n: 3 }])) });
    window.oneComboAdj = key => (key in LEARNED ? LEARNED[key] : 0);
    oneAgentCriteria().combo = {};
    const x = new Date(); x.setDate(x.getDate() - 7);
    const d = x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
    adjHist = [{ d, v: { "Action|Adventure": 0, "Action|Thriller": 0, "Action|Crime": 0 } }];
    cascadeNewsSeen = "";
    saveCascades();
    window.CascadePersistence.pushViewField = () => {};
    const orig = knowsYou;
    knowsYou = () => ({ ...orig(), overall, level });
    watchMoodSel = "me";
    render();
  }, [LEARNED, level, overall]);
}

for (const w of [390, 375, 320]) {
  for (const [level, overall] of LEVELS) {
    test(`CAS-2256 AC1: ${w}px, "${level}": level name, bar and ✕ inside the learned card`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 844 });
      await setup(page, level, overall);
      await expect(page.locator("#cascadeNews")).toBeVisible();
      const g = await page.evaluate(() => {
        const c = document.querySelector("#cascadeNews"), cb = c.getBoundingClientRect();
        const r = s => { const e = c.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width }; };
        return { box: { l: cb.left, r: cb.right }, name: r(".cnr > b"), bar: r(".kylvbar"), x: r(".clx") };
      });
      for (const k of ["name", "bar", "x"]) {
        expect(g[k], k).not.toBeNull();
        expect(g[k].l, k + " left").toBeGreaterThanOrEqual(g.box.l - 0.5);
        expect(g[k].r, k + " right").toBeLessThanOrEqual(g.box.r + 0.5);
      }
      expect(g.bar.w).toBeGreaterThan(20);
    });
  }
}
