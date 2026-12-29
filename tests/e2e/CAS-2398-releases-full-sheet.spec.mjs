// CAS-2398: Releases · Movies and Releases · Shows sheets get full list settings (genres, Streaming on, all filters)
// but no rename, delete, type or position.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2398aaaa-0000-4000-8000-000000000001", user_id: "cas2398-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2398-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2398ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2398-user", email: "cas2398@example.com" }, access_token: "fake" } } }); }),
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

const yr = n => new Date(Date.now() - n * 365 * 864e5).toISOString().slice(0, 10);
const mkShow = (n, title, genres, service, status = "included_streaming") => ({ id: "tv:" + n, media: "show", tmdb_id: n, title,
  year: yr(0.1).slice(0, 4), first_air_date: yr(0.1), latest_season_air_date: yr(0.1), status_tmdb: "Returning Series",
  show_type: "Scripted", number_of_seasons: 2, genres, age_rating: "MA 15+", creators: [], cast: [],
  offers: [{ service, type: "sub", price: null }], score: 80, trailers: [], status: [status] });
const SHOWS = [
  mkShow(1, "Drama Show", ["Drama"], "Netflix"),
  mkShow(2, "Reality Show", ["Reality"], "Netflix"),
  mkShow(3, "Hayu Show", ["Reality"], "Hayu"),
  mkShow(4, "Genreless Show", [], "Netflix"),
];
async function boot(page){
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: SHOWS.length } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: SHOWS }));
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2398ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => {
    applyShowsFlag(true);
    prefs.on = true;   // the account's My services switch: without it nothing is service-scoped and a Hayu-only show is not filtered out
    prefs.sub.add("Netflix");
    if(!SUB_SERVICES.includes("Hayu")) SUB_SERVICES.push("Hayu");
  });
  await page.waitForFunction(() => !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
}
async function openFeedSheet(page, id){
  await page.evaluate(() => { if(document.querySelector("#watchSheet.open")) closeWatchSheet(); });
  // A chip that is not yet selected needs a first tap to select it; once selected, a tap opens its sheet.
  const wasOn = await page.evaluate(sel => !!document.querySelector(sel + ".on"), `#watchTop [data-mood=${id}]`);
  if(!wasOn){
    await page.click(`#watchTop [data-mood=${id}]`);
    await page.waitForSelector(`#watchTop [data-mood=${id}].on .moodedit`, { state: "visible" });
  }
  if(!(await page.evaluate(() => !!document.querySelector("#watchSheet.open")))) await page.click(`#watchTop [data-mood=${id}]`);
  await page.waitForFunction(() => !!document.querySelector("#watchSheetBody .oamsec"), null, { timeout: 5000 });
}
const titles = page => page.evaluate(() => showsListRows(releasesShowsMood()).map(s => s.title).sort());

for (const id of ["releases", "releases_shows"]) {
  test(`CAS-2398 AC1: ${id} sheet has the full sections and none of the list-only ones`, async ({ page }) => {
    await boot(page);
    await openFeedSheet(page, id);
    const sheet = await page.evaluate(() => ({
      text: document.getElementById("watchSheetBody").innerText,
      name: !!document.getElementById("oamMoodName"),
      del: getComputedStyle(document.getElementById("moodDeleteBtn")).display !== "none",
    }));
    for (const s of ["HOW THIS LIST FINDS", "STREAMING ON", "HOW MANY", "MORE FILTERS"]) expect(sheet.text).toContain(s);
    expect(sheet.name).toBe(false);
    expect(sheet.del).toBe(false);
    for (const s of ["LIST NAME", "Delete this list", "THIS LIST IS FOR", "POSITION IN YOUR LIST ROW"]) expect(sheet.text).not.toContain(s);
  });
}

test("CAS-2398 AC2: defaults leave the Releases · Shows feed as it was", async ({ page }) => {
  await boot(page);
  // Before: every show with a status on My services (Hayu is not mine), genre-less shows included.
  expect(await titles(page)).toEqual(["Drama Show", "Genreless Show", "Reality Show"]);
  const counts = await page.evaluate(() => showsListStatusCounts(releasesShowsMood()));
  expect(counts).toEqual({ upcoming: 0, rental: 0, included_streaming: 3 });
});

test("CAS-2398 AC3: genre Off removes a show; a Hayu pick brings in a Hayu-only show", async ({ page }) => {
  await boot(page);
  await openFeedSheet(page, "releases_shows");
  await page.evaluate(() => { delete oamDraft.picks.Reality; oamSaveMoodFromSheet(); });
  expect(await titles(page)).not.toContain("Reality Show");
  expect(await titles(page)).toContain("Drama Show");
  await openFeedSheet(page, "releases_shows");
  await page.evaluate(() => { oamDraft.picks.Reality = "incl"; oamDraft.svcPicks.add("Hayu"); oamSaveMoodFromSheet(); });
  expect(await titles(page)).toContain("Hayu Show");
});

test("CAS-2398 AC4: Releases stays first and is never offered in Add to list", async ({ page }) => {
  await boot(page);
  const first = await page.evaluate(() => [...document.querySelectorAll("#watchTop .lbxrow [data-mood]")].map(e => e.dataset.mood)[0]);
  expect(first).toBe("releases");
  const offered = await page.evaluate(() => oamMoodsListReal().filter(m => m.id !== "releases" && m.id !== RELEASES_SHOWS_ID).map(m => m.id));
  expect(offered).not.toContain("releases");
  expect(offered).not.toContain("releases_shows");
});
