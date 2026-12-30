// CAS-2403: a list can hold movies, shows or both. A new list defaults to Both, an existing Movies list can be changed to
// Both (and then lists shows), and "Add to list" on a show card offers the Both list.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2403aaaa-0000-4000-8000-000000000001", user_id: "cas2403-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];   // no `medium`: saved before CAS-2403, so Movies
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2403-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2403ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2403-user", email: "cas2403@example.com" }, access_token: "fake" } } }); }),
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

const show = (n, title, extra) => ({ id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  seasons: [{ n: 1, air_date: "2022-03-01" }, { n: 2, air_date: "2024-03-01" }], genres: ["Crime", "Drama"], age_rating: "MA 15+",
  creators: ["Ann Creator"], cast: ["Bea Actor"], synopsis: "A long synopsis that certainly runs past two lines on a phone, so that the closed card has to cut it with an ellipsis like a movie card does.",
  offers: [{ service: "Netflix", type: "sub", price: null }], trailers: [], status: ["included_streaming"], ...extra });
const SHOWS_FIXTURE = [show(1, "Alpha", { score: 80 }), show(2, "Bravo", { score: 86, genres: ["Animation", "Action"] }),
  show(3, "Charlie", { score: 84, genres: ["Comedy", "Drama"], status_tmdb: "Ended" }), show(4, "Delta", { score: null, genres: ["Kids"] })];

async function boot(page, w = 390){
  await page.setViewportSize({ width: w, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 4 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: SHOWS_FIXTURE }));
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2403ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  
}


test("CAS-2403: a new list defaults to Both", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => openOamMoodSheetForNew());
  await expect(page.locator('#oamMediumSeg button[data-medium="both"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#watchSheetBody")).toContainText("Both: one set of settings. Movies and shows are each ranked on their own and take turns in the list.");
});

test("CAS-2403: changing an existing Movies list to Both and saving adds shows to it", async ({ page }) => {
  await boot(page);
  const before = await page.evaluate(() => moodMedium(oamMoodsListReal().find(m => m.id === "l1")));
  expect(before).toBe("movies");
  expect(await page.evaluate(() => SHOWS.filter(s => filmInOneAgentMood(s, oamMoodsListReal().find(m => m.id === "l1"), oneAgentCriteria())).length)).toBe(0);   // CAS-2406: real membership (showsListRows ignores the list's medium)
  await page.evaluate(() => openOamMoodSheetFor("l1"));
  await page.locator('#oamMediumSeg button[data-medium="both"]').click();
  await page.evaluate(() => oamSaveMoodFromSheet());
  expect(await page.evaluate(() => moodMedium(oamMoodsListReal().find(m => m.id === "l1")))).toBe("both");
  expect(await page.evaluate(() => SHOWS.filter(s => filmInOneAgentMood(s, oamMoodsListReal().find(m => m.id === "l1"), oneAgentCriteria())).length)).toBeGreaterThan(0);
});

test("CAS-2403: Add to list on a show card offers the Both list", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { const m = oamMoodsListReal().find(x => x.id === "l1"); oamMutateMood("l1", md => { md.medium = "both"; }); setWatchMood("l1"); });
  await page.evaluate(() => { const card = document.querySelector('[id="card-tv:1"]'); if(card) card.scrollIntoView(); });
  const names = await page.evaluate(() => showListsReal().map(m => m.name));
  expect(names).toContain("Partner");
});
