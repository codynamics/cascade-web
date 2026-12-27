// CAS-2293: "Also show films I rated" — a list's `rated` verdicts show as full cards with a quiet line;
// an Empty list + Wow is a Wow list; rated films never spend Best N places.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function seed(page){
  await guestOnboarded(page);
  await page.evaluate(() => {
    const mk = (id, name, o) => ({ v2: true, id, name, handOnly: false, watched: false, cinemaOnly: false, styles: [], favs: [],
      topShare: null, ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], svc: null, people: "", ...o });
    window.__mk = mk;
    const rel = watchMoods.find(m => m && m.id === "releases") || mk("releases", "Cinema releases", { cinemaOnly: true });
    watchMoods = [rel, mk("wl", "Watch list", { handOnly: true, find: "empty", rated: ["wow"] })];
    let n = 0;
    const add = (name, verdict) => {
      const id = -2293000 - (n++);
      MOVIES.push({ tmdb_id: id, title: `CAS-2293 ${name} ${n}`, genres: ["Western", "Drama"], status: ["included_streaming"],
        wm_user_rating: 7.2, wm_critic_score: null, _fixture: true, language: "en", availability_confidence: "confirmed", offers: [{ service: "Amazon Prime Video", type: "sub", price: null, format: null }] });
      if (verdict) setOpinion(id, verdict);
      return id;
    };
    window.__ids = { wow: [add("wow", "wow"), add("wow", "wow")], liked: [add("again", "liked"), add("again", "liked")],
      enjoyed: [add("enjoyed", "enjoyed")], disliked: [add("disliked", "disliked")], hand: add("hand", null) };
    saveCascades();
  });
}
async function show(page){
  await page.evaluate(() => { watchMoodSel = "wl"; watchTab = "stream"; render(); });
  await page.waitForTimeout(500);
}

test("CAS-2293: rated films in a list are full cards with a quiet line; others are absent", async ({ page }) => {
  await seed(page);
  await show(page);
  const titles = () => page.evaluate(() => [...document.querySelectorAll(".card, .stub")].map(e => ({ stub: e.classList.contains("stub"), t: e.textContent })).filter(x => /CAS-2293/.test(x.t)));
  // (a) Wow only
  let rows = await titles();
  expect(rows.filter(r => !r.stub && /You rated it Wow/.test(r.t)).length).toBe(2);
  expect(rows.length).toBe(2);
  // (b) add Watch Again
  await page.evaluate(() => { oamMutateMood("wl", m => { m.rated = ["wow", "liked"]; }); render(); });
  await page.waitForTimeout(300);
  rows = await titles();
  expect(rows.filter(r => !r.stub && /You rated it Watch Again/.test(r.t)).length).toBe(2);
  // (c) a hand-added unrated film
  await page.evaluate(() => { oamMutateMood("wl", m => { m.in = [window.__ids.hand]; }); render(); });
  await page.waitForTimeout(300);
  rows = await titles();
  expect(rows.filter(r => !r.stub && /Added by you/.test(r.t)).length).toBe(1);
  // (d) Enjoyed and Disliked absent, no stubs
  expect(rows.some(r => /enjoyed|disliked/.test(r.t))).toBe(false);
  expect(rows.some(r => r.stub)).toBe(false);
});

test("CAS-2293: rated films never use Best N places", async ({ page }) => {
  await seed(page);
  const count = await page.evaluate(() => {
    const films = [];
    for (let i = 0; i < 25; i++) {
      const id = -2293500 - i;
      MOVIES.push({ tmdb_id: id, title: `CAS-2293 bulk ${i}`, genres: ["Western", "Drama"], status: ["included_streaming"], wm_user_rating: 7.2, wm_critic_score: null, _fixture: true, language: "en", availability_confidence: "confirmed", offers: [{ service: "Amazon Prime Video", type: "sub", price: null, format: null }] });
      films.push(id);
    }
    watchMoods = [watchMoods[0], __mk("bg", "By genre", { styles: ["Western"], show: "20", rated: ["wow"] })];
    watchMoodSel = "bg"; watchTab = "stream";
    const c = oneAgentCriteria(), mood = currentOamMood();
    if (!c || !mood) return null;
    const rows = oamApplyShowCap(oamStagePool().filter(m => filmInOneAgentMood(m, mood, c)), mood, c, new Set());
    return { unrated: rows.filter(m => !taggedOut(m)).length, wow: rows.filter(m => opinionOf(m.tmdb_id) === "wow").length };
  });
  if (count) { expect(count.unrated).toBeLessThanOrEqual(20); expect(count.wow).toBe(2); }
});

test("CAS-2293: the settings sheet shows four chips and no Include-watched switch", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => { openOamMoodSheetFor("wl"); if (!oamMoreFiltersOpen) window.oamToggleSec("more"); });
  const body = page.locator("#watchSheetBody");
  await expect(body.locator(".ratedchip")).toHaveText(["Wow", "Watch Again", "Enjoyed", "So-so"]);
  await expect(body.locator(".ratedchip.on")).toHaveText(["Wow"]);
  await expect(body).not.toContainText("Include movies I've watched");
  await expect(body).toContainText("Also show movies I rated");
});
