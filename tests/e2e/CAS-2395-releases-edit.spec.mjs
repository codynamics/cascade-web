// CAS-2395: Releases · Movies and Releases · Shows show the edit icon when selected and open their view-settings sheet.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2395aaaa-0000-4000-8000-000000000001", user_id: "cas2395-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2395-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2395ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2395-user", email: "cas2395@example.com" }, access_token: "fake" } } }); }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
        signInWithPassword: async () => ({ data: {}, error: null }),
        signUp: async () => ({ data: {}, error: null }),
        signOut: async () => ({ error: null }),
      },
      from: (table) => {
        if(table === "cascades") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [SEEDED_CASCADE], error: null }) }) }),
          upsert: () => chain(), delete: () => chain() };
        if(table === "user_prefs") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [PREFS_ROW], error: null }) }),
          range: () => Promise.resolve({ data: [PREFS_ROW], error: null }) }), upsert: () => chain() };
        return chain();
      },
    };
  } };
`;

// Two stand-in shows: one aired this year, one whose latest season aired about 3 years ago.
const yr = n => new Date(Date.now() - n * 365 * 864e5).toISOString().slice(0, 10);
const mkShow = (n, title, d) => ({ id: "tv:" + n, media: "show", tmdb_id: n, title, year: d.slice(0, 4), first_air_date: d,
  latest_season_air_date: d, status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }],
  score: 80, trailers: [], status: ["included_streaming"] });
const SHOWS = [mkShow(1, "Fresh Show", yr(0.1)), mkShow(2, "Old Show", yr(3))];
async function boot(page){
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: SHOWS.length } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: SHOWS }));
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2395ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => !!document.querySelector('#watchTop .lbxrow'), null, { timeout: 30_000 });
}
async function checkSheet(page, id, title){
  await page.click(`#watchTop [data-mood=${id}]`);              // select
  await page.waitForSelector(`#watchTop [data-mood=${id}].on .moodedit`, { state: "visible" });
  await page.click(`#watchTop [data-mood=${id}]`);              // tap the selected chip again
  await page.waitForSelector("#watchSheet.open, #watchSheet.show, #watchSheet[aria-hidden=false]", { timeout: 5000 }).catch(() => {});
  const sheet = await page.evaluate(() => {
    const b = document.getElementById("watchSheetBody");
    return { text: b.innerText, name: !!document.getElementById("oamMoodName"),
      del: getComputedStyle(document.getElementById("moodDeleteBtn")).display !== "none",
      title: document.getElementById("watchSheetTitle").textContent };
  });
  expect(sheet.text).toContain("HOW MANY");
  expect(sheet.text).toContain("MORE FILTERS");
  expect(sheet.name).toBe(false);
  expect(sheet.text).not.toContain("Delete this list");
  expect(sheet.del).toBe(false);
  expect(sheet.title).toBe(title);
  await page.evaluate(() => closeWatchSheet());
}

test("CAS-2395 AC1: both Releases chips show the edit icon when selected and open a feed sheet", async ({ page }) => {
  await boot(page);
  await checkSheet(page, "releases", "Releases \u00b7 Movies");
  await checkSheet(page, "releases_shows", "Releases \u00b7 Shows");
});

test("CAS-2395 AC2: Releases · Shows How far back drives its feed", async ({ page }) => {
  await boot(page);
  const titles = () => page.evaluate(() => showsListRows(releasesShowsMood()).map(s => s.title));
  await page.click("#watchTop [data-mood=releases_shows]");
  expect(await titles()).toEqual(expect.arrayContaining(["Fresh Show", "Old Show"]));
  const setYears = async (years) => {
    await page.click("#watchTop [data-mood=releases_shows]");
    await page.evaluate(() => { oamMoreFiltersOpen = true; renderOamMoodSheetBody(); });
    await page.evaluate(y => { setOamDraftYears(y); oamSaveMoodFromSheet(); }, years);
  };
  await setYears(1);
  expect(await titles()).toEqual(["Fresh Show"]);
  await setYears(0);
  expect(await titles()).toEqual(expect.arrayContaining(["Fresh Show", "Old Show"]));
});
