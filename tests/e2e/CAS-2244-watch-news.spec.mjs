// CAS-2244: Watch shows a "Cascade learned more about you" card (instead of the Train line) when CAS-2243 counts new
// adjustments not yet dismissed (view.cascadeNewsSeen); otherwise the Train Cascade line. 390x844.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const LEARNED = { "Action|Adventure": 8, "Action|Thriller": -6, "Action|Crime": 12 };

// n = ratings per stubbed combination. 3 gives the 43% "Knows you well" member; 2 gives a member under 40%
// (a pair with 1-2 ratings counts 0.4, not 1) whose pairs still carry a learned value (CAS-2290: a pair's first rating
// moves no score, so n=1 would give no adjustment and no card). Train Cascade is only offered under 40% (CAS-2194).
async function setup(page, n = 3) {
  await guestOnboarded(page);
  await page.evaluate(([LEARNED, n]) => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action"], favs: [] }), mk("partner", "Partner", { styles: ["Action"], favs: [] })];
    window.oneAgentProfile = () => ({ baseline: 0, pairs: Object.fromEntries(Object.keys(LEARNED).map(k => [k, { primary: k.split("|")[0], other: k.split("|")[1], sum: 1, n }])) });
    window.oneComboAdj = key => (key in LEARNED ? LEARNED[key] : 0);
    oneAgentCriteria().combo = {};
    const x = new Date(); x.setDate(x.getDate() - 7);
    const d = x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
    adjHist = [{ d, v: { "Action|Adventure": 0, "Action|Thriller": 0, "Action|Crime": 0 } }];
    cascadeNewsSeen = "";
    saveCascades();
    window.__pushed = {};
    window.CascadePersistence.pushViewField = (k, v) => { window.__pushed[k] = v; };
    watchMoodSel = "me";
    render();
  }, [LEARNED, n]);
}
const pick = (page, id) => page.evaluate(id => { watchMoodSel = id; applyMoodToState(currentMood()); render(); }, id);

test("CAS-2244 AC1a: the learned card shows on Me and Partner, no Train line", async ({ page }) => {
  await setup(page);
  for (const id of ["me", "partner"]) {
    await pick(page, id);
    const card = page.locator("#cascadeNews");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Cascade learned more about you");
    await expect(card).toContainText("It made 3 score adjustments this week, from your ratings.");
    const level = await page.evaluate(() => knowsYou().level);
    await expect(card.locator(".cnr > b")).toHaveText(level);
    await expect(card.locator(".kylvbar")).toHaveCount(1);
    await expect(card).not.toContainText("Train Cascade");
    await expect(page.locator("#cascadeLine")).toHaveCount(0);
  }
});

test("CAS-2244 AC1b: under 40% known, ✕ hides the card on every list and after a reload; the Train line shows instead", async ({ page }) => {
  await setup(page, 2);
  expect(await page.evaluate(() => knowsYou().overall)).toBeLessThan(40);
  await page.locator("#cascadeNews .clx").click();
  await expect(page.locator("#cascadeNews")).toHaveCount(0);
  const pushed = await page.evaluate(() => window.__pushed.cascadeNewsSeen);
  expect(pushed).toMatch(/\S/);
  await expect(page.locator("#cascadeLine .cla")).toHaveText("Train Cascade ›");
  for (const id of ["partner", "releases"]) { await pick(page, id); await expect(page.locator("#cascadeNews")).toHaveCount(0); }
  await pick(page, "me");
  await page.evaluate(v => { cascadeNewsSeen = ""; cascadeNewsSeen = v; render(); }, pushed);
  await expect(page.locator("#cascadeNews")).toHaveCount(0);
  await expect(page.locator("#cascadeLine .cla")).toHaveText("Train Cascade ›");
});

test("CAS-2244 AC1b: at 40% known or more, ✕ hides the card and no Train line shows (Train is only offered under 40%)", async ({ page }) => {
  await setup(page, 3);
  expect(await page.evaluate(() => knowsYou().overall)).toBeGreaterThanOrEqual(40);
  await page.locator("#cascadeNews .clx").click();
  await expect(page.locator("#cascadeNews")).toHaveCount(0);
  expect(await page.evaluate(() => window.__pushed.cascadeNewsSeen)).toMatch(/\S/);
  await expect(page.locator("#cascadeLine")).toHaveCount(0);
  for (const id of ["partner", "releases"]) {
    await pick(page, id);
    await expect(page.locator("#cascadeNews")).toHaveCount(0);
    await expect(page.locator("#cascadeLine")).toHaveCount(0);
  }
});

test("CAS-2244 AC1c: no 'Review in Taste' text on Watch", async ({ page }) => {
  await setup(page);
  await expect(page.locator("body")).not.toContainText("Review in Taste");
  await page.locator("#cascadeNews .clx").click();
  await expect(page.locator("body")).not.toContainText("Review in Taste");
});
