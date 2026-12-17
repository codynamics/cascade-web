// CAS-2243: Taste applies adjustments automatically — coloured steps, Set by you / Auto, weekly activity, nav dot,
// heart left of the genre name. 390x844. Learned values and verdict counts are stubbed (oneAgentProfile/oneComboAdj).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const LEARNED = { "Action|Adventure": 8, "Action|Thriller": -6, "Action|Comedy": 0, "Action|Crime": 12 };

async function seed(page, { hist } = {}) {
  await guestOnboarded(page);
  await page.evaluate(({ LEARNED, hist }) => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Drama", "Comedy"], favs: ["Action"] })];
    window.oneAgentProfile = () => ({ baseline: 0, pairs: Object.fromEntries(Object.keys(LEARNED).map(k => [k, { primary: k.split("|")[0], other: k.split("|")[1], sum: 1, n: 3 }])) });
    window.oneComboAdj = key => (key in LEARNED ? LEARNED[key] : 0);
    const c = oneAgentCriteria(); c.combo = {};
    adjHist = hist ? hist.map(h => ({ d: (() => { const x = new Date(); x.setDate(x.getDate() - h.ago); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); })(), v: h.v })) : [];
    tasteSeenAdj = "";
    saveCascades();
    watchMoodSel = "me";
    render();
    updateAgentNavDot();
  }, { LEARNED, hist });
}
async function openTasteAction(page) {
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  const row = page.locator('#oaList .oarow[data-style="Action"]');
  await row.locator(".oarowleft").click();
  await expect(row).toHaveClass(/oa-open/);
  return row;
}

test("CAS-2243: no review controls; steps are coloured by sign; value text matches", async ({ page }) => {
  await seed(page);
  const row = await openTasteAction(page);
  const body = page.locator("#agentsBody");
  await expect(body).not.toContainText("to review");
  await expect(body).not.toContainText("Apply");
  await expect(body).not.toContainText("Skip");
  const pos = row.locator('.oacrow[data-key="Action|Adventure"]');
  const posStep = pos.locator(".oacstep.on");
  await expect(posStep).toHaveText("+10");
  expect(await posStep.evaluate(el => getComputedStyle(el).borderTopColor)).toBe("rgba(94, 234, 212, 0.55)");
  expect(await pos.locator(".oacval").evaluate(el => getComputedStyle(el).color)).toBe("rgb(122, 240, 220)");
  await expect(pos.locator(".oacval")).toHaveText("+8");
  const neg = row.locator('.oacrow[data-key="Action|Thriller"]');
  await expect(neg.locator(".oacstep.on")).toHaveText("−5");
  expect(await neg.locator(".oacstep.on").evaluate(el => getComputedStyle(el).borderTopColor)).toBe("rgba(240, 160, 96, 0.55)");
  expect(await neg.locator(".oacval").evaluate(el => getComputedStyle(el).color)).toBe("rgb(255, 178, 122)");
  await expect(page.locator(".oacstep.prop")).toHaveCount(0);
});

test("CAS-2243: setting a step shows Set by you · Auto ↺; the chip hands it back to Cascade", async ({ page }) => {
  await seed(page);
  const row = await openTasteAction(page);
  const r = row.locator('.oacrow[data-key="Action|Adventure"]');
  await expect(r.locator(".oasetchip")).toHaveCount(0);
  await r.locator('.oacstep[data-step="-10"]').click();
  await expect(r.locator(".oasetchip")).toHaveText("Set by you · Auto ↺");
  await expect(r.locator(".oacstep.on")).toHaveText("−10");
  expect(await r.locator(".oacstep.on").evaluate(el => getComputedStyle(el).boxShadow)).toContain("255, 255, 255");
  await r.locator(".oasetchip").click();
  await expect(r.locator(".oasetchip")).toHaveCount(0);
  await expect(r.locator(".oacstep.on")).toHaveText("+10");
  await expect(r.locator(".oacval")).toHaveText("+8");
  expect(await page.evaluate(() => "Action|Adventure" in oneAgentCriteria().combo)).toBe(false);
});

test("CAS-2243: a 7-day-old history that differs on 3 combos gives the card line and a digit-free nav dot", async ({ page }) => {
  // 3 combos moved a step (Adventure 0->+8, Thriller 0->-6, Crime 0->+12); Comedy unchanged.
  await seed(page, { hist: [{ ago: 7, v: { "Action|Adventure": 0, "Action|Thriller": 0, "Action|Comedy": 0, "Action|Crime": 0 } }] });
  const dot = page.locator("#agentsBtn .oabadge");
  await expect(dot).toHaveCount(1);
  expect(((await dot.innerText()) || "").trim()).toBe("");
  // The app zooms the whole page by --ui-scale (CAS-157), so a 10px dot draws at 10 * zoom. Check the dot's own CSS
  // size (10px, round) and that it draws at exactly that size times the zoom.
  const geo = await dot.evaluate(el => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    return { w: parseFloat(cs.width), h: parseFloat(cs.height), radius: cs.borderTopLeftRadius, zoom, drawnW: r.width, drawnH: r.height };
  });
  expect(Math.round(geo.w)).toBe(10);
  expect(Math.round(geo.h)).toBe(10);
  expect(geo.radius).toMatch(/^(50%|[5-9]\d*(\.\d+)?px)$/);
  expect(Math.abs(geo.drawnW - 10 * geo.zoom)).toBeLessThan(0.6);
  expect(Math.abs(geo.drawnH - geo.drawnW)).toBeLessThan(0.6);
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveText("✦ 3 score adjustments in the last 7 days");
  // opening Taste marks it seen: the dot goes
  await page.evaluate(() => updateAgentNavDot());
  await expect(page.locator("#agentsBtn .oabadge")).toHaveCount(0);
  expect(await page.evaluate(() => tasteSeenAdj.length > 0)).toBe(true);
  // CAS-2264: the Action row counts adjustments (3 combos moved a step), not points
  await expect(page.locator('#oaList .oarow[data-style="Action"] .oawk')).toHaveText("3 adjustments this week");
});

test("CAS-2243: no change in 7 days hides the line and the dot", async ({ page }) => {
  await seed(page, { hist: [{ ago: 7, v: LEARNED }] });
  await expect(page.locator("#agentsBtn .oabadge")).toHaveCount(0);
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  await expect(page.locator("#scoreAdjustBox .sabsug")).toHaveCount(0);
  await expect(page.locator("#oaList .oawk")).toHaveCount(0);
});

test("CAS-2243: the favourite heart sits before the genre name", async ({ page }) => {
  await seed(page);
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  const name = page.locator('#oaList .oarow[data-style="Action"] .oastyname');
  const heart = name.locator(".oaheart");
  await expect(heart).toHaveCount(1);
  const hb = await heart.boundingBox(), nb = await name.boundingBox();
  expect(hb.x).toBeLessThanOrEqual(nb.x + 2);
  expect(await name.evaluate(el => el.firstElementChild.className)).toContain("oaheart");
  expect(await name.evaluate(el => getComputedStyle(el).color)).not.toBe(await heart.evaluate(el => getComputedStyle(el).color));   // the name stays white, the heart orange
});
