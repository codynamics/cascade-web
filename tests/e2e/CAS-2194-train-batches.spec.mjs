// CAS-2194: Train Cascade is one streaming batch of up to 40, stored in view.train, replaced only when Train is opened
// after 10 are rated (or 7 days / none left), paused while suggestions wait. 390x844, member under 40%.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page) {
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("me", "Me", { styles: ["Action", "Drama", "Comedy"], favs: [] })];
    saveCascades();
    watchMoodSel = "me";
    render();
  });
}
const rate = (page, n) => page.evaluate(n => {
  const ids = trainState().items.slice(0, n).map(e => e.film.tmdb_id);
  ids.forEach(id => { watched.add(id); setOpinion(id, "enjoyed"); });
  _oneAgentProfileCache = null; _tasteProfileCache = null;
  return ids;
}, n);
const batch = page => page.evaluate(() => JSON.parse(JSON.stringify(trainBatch)));
const reopen = async page => { await page.evaluate(() => { setWatchMood("me"); setWatchMood("train"); }); await page.waitForTimeout(300); };

test("CAS-2194 AC2: opening Train shows no stage boxes and the new-batch banner; 10 ratings then reopen replaces the batch; 3 keep it", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => setWatchMood("train"));
  await expect(page.locator(".stgroups")).toHaveCount(0);
  await expect(page.locator("#trainBanner")).toContainText("New films to rate");
  await expect(page.locator("#trainBanner")).toContainText("0 of 10 rated");
  const b0 = await batch(page);
  expect(b0.ids.length).toBeGreaterThan(0);
  expect(b0.ids.length).toBeLessThanOrEqual(40);

  // 3 ratings and reopen: same batch, banner now reads "Train Cascade".
  await rate(page, 3);
  await reopen(page);
  const b1 = await batch(page);
  expect(b1.ids).toEqual(b0.ids);
  await expect(page.locator("#trainBanner")).toContainText("Train Cascade");
  await expect(page.locator("#trainBanner")).toContainText("3 of 10 rated");

  // 7 more (10 in all) and reopen: a new batch; the old unrated films are recorded as passed.
  await rate(page, 7);
  const rated = new Set(await page.evaluate(b => b.ids.filter(id => !!opinionOf(id)), b0));
  const oldUnrated = b0.ids.filter(id => !rated.has(id));
  await reopen(page);
  const b2 = await batch(page);
  expect(b2.ids).not.toEqual(b0.ids);
  await expect(page.locator("#trainBanner")).toContainText("New films to rate");
  oldUnrated.forEach(id => expect(Object.keys(b2.passed)).toContain(String(id)));
  const overlap = b2.ids.filter(id => oldUnrated.includes(id));
  expect(overlap.length).toBeLessThan(Math.max(1, oldUnrated.length));
  await expect(page.locator(".stgroups")).toHaveCount(0);
});

test("CAS-2194 AC3: every Train genre with a pending suggestion shows the paused card and no film cards", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    const genres = knowsYou().genres.filter(x => x.pct < 40).map(x => x.genre);
    window.tasteRecs = () => genres.map(style => ({ style, keys: [{ key: style + "|X", other: "X", from: 0, to: 1 }] }));
    setWatchMood("train");
  });
  await expect(page.locator("#trainPaused")).toContainText("Cascade has learned from your ratings");
  await expect(page.locator("#trainPaused .tpbtn")).toContainText("Review in Taste");
  await expect(page.locator("#list .card, .card[id^=\"card-\"]")).toHaveCount(0);
  expect(await page.evaluate(() => trainState().items.length)).toBe(0);
});

test("CAS-2194 AC4: the batch survives the saved view being adopted again", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => setWatchMood("train"));
  const b0 = await batch(page);
  await page.evaluate(saved => { trainBatch = null; trainAdoptView({ train: saved }); }, b0);
  await reopen(page);
  expect((await batch(page)).ids).toEqual(b0.ids);
});
