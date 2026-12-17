// CAS-2264: the learned card's bar stays inside the card; Taste genre rows count adjustments (not points);
// the Score adjustments sentence is reworded.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

const LEARNED = { "Action|Adventure": 8, "Action|Thriller": -6, "Action|Crime": 12, "Science Fiction|Thriller": 9, "Action|Comedy": 0 };

async function seed(page, hist) {
  await guestOnboarded(page);
  await page.evaluate(({ LEARNED, hist }) => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Science Fiction"], favs: [] })];
    window.oneAgentProfile = () => ({ baseline: 0, pairs: Object.fromEntries(Object.keys(LEARNED).map(k => [k, { primary: k.split("|")[0], other: k.split("|")[1], sum: 1, n: 3 }])) });
    window.oneComboAdj = key => (key in LEARNED ? LEARNED[key] : 0);
    oneAgentCriteria().combo = {};
    const iso = x => x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
    const d = new Date(); d.setDate(d.getDate() - 7);
    adjHist = hist ? [{ d: iso(d), v: Object.fromEntries(Object.keys(LEARNED).map(k => [k, 0])) }] : [];
    tasteSeenAdj = ""; cascadeNewsSeen = "";
    window.CascadePersistence.pushViewField = () => {};
    saveCascades();
    watchMoodSel = "me";
    render();
  }, { LEARNED, hist });
}

for (const [w, h] of [[390, 844], [320, 700]]) {
  test(`CAS-2264 AC1: ${w}px: the bar stays inside the learned card and the usual line`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await seed(page, true);
    const card = page.locator("#cascadeNews");
    await expect(card).toBeVisible();
    const g = await page.evaluate(() => {
      const c = document.querySelector("#cascadeNews").getBoundingClientRect(), b = document.querySelector("#cascadeNews .kylvbar").getBoundingClientRect();
      return { cr: c.right, br: b.right, w: b.width };
    });
    expect(g.w).toBeGreaterThan(0);
    expect(g.br).toBeLessThanOrEqual(g.cr - 38 + 0.5);
    // the usual line
    await page.evaluate(() => { cascadeNewsSeen = adjActivity().sig; render(); });
    await expect(page.locator("#cascadeNews")).toHaveCount(0);
    const line = page.locator("#cascadeLine");
    if (await line.count()) {
      const l = await page.evaluate(() => ({ lr: document.querySelector("#cascadeLine").getBoundingClientRect().right, br: document.querySelector("#cascadeLine .kylvbar").getBoundingClientRect().right }));
      expect(l.br).toBeLessThanOrEqual(l.lr + 0.5);
    }
  });
}

test("CAS-2264 AC2/3: genre rows count adjustments and add up to the card total; sentence reworded", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, true);
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  const act = page.locator('#oaList .oarow[data-style="Action"] .oawk'), sf = page.locator('#oaList .oarow[data-style="Science Fiction"] .oawk');
  await expect(act).toHaveText("3 adjustments this week");
  await expect(sf).toHaveText("1 adjustment this week");
  const rows = await page.locator("#oaList .oarow").allInnerTexts();
  for (const t of rows) expect(t).not.toMatch(/[+−-]\d+ this week/);
  const total = Number(/(\d+) score adjustment/.exec(await page.locator("#scoreAdjustBox .sabsug").innerText())[1]);
  const sum = (await page.locator("#oaList .oawk").allInnerTexts()).reduce((a, t) => a + Number(/^(\d+)/.exec(t)[1]), 0);
  expect(sum).toBe(total);
  expect(await act.evaluate(el => { const s = getComputedStyle(el); return s.color + "|" + s.fontWeight; })).toBe("rgb(207, 202, 245)|600");
  await expect(page.locator("#scoreAdjustBox .sabbody").first()).toHaveText("Cascade adjusts scores up or down based on what you rate.");
});
