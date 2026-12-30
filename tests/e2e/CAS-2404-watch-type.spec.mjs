// CAS-2404: Watch top — Getting to know you first, one All / Movies / Shows button on a Both list, a type icon on every card.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2404aaaa-0000-4000-8000-000000000001", user_id: "cas2404-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];   // no `medium`: saved before CAS-2403, so Movies
MOODS[1].medium = "both";   // CAS-2404: Me is a Both list; Partner/Family/Weekend stay Movies
const VIEW = { moods: MOODS, mood: "me" };

const supabaseScript = (VIEW) => `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2404-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2404ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2404-user", email: "cas2404@example.com" }, access_token: "fake" } } }); }),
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

async function boot(page, w = 390, extraView = {}){
  await page.setViewportSize({ width: w, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 4 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: SHOWS_FIXTURE }));
  await bootAlreadySignedIn(page, { supabaseScript: supabaseScript({ ...VIEW, ...extraView }), resolveFnName: "__cas2404ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  
}


test("CAS-2404: Getting to know you sits above the lists row; the type button cycles All, Movies, Shows and is hidden on a Movies list", async ({ page }) => {
  await boot(page);
  const order = await page.evaluate(() => { const l = document.querySelector("#cascadeLine"), r = document.querySelector(".moodrow");
    return !l || !r || !!(l.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING); });
  expect(order).toBe(true);
  await page.evaluate(() => { setWatchMood("me"); setWatchStage("stream"); });
  const btn = page.locator(".stgroups #watchTypeBtn");
  await expect(btn).toBeVisible();
  await expect(btn.locator(".tblbl")).toHaveText("All");
  await btn.click(); await expect(btn.locator(".tblbl")).toHaveText("Movies");
  await btn.click(); await expect(btn.locator(".tblbl")).toHaveText("Shows");
  const r = await page.evaluate(() => ({ cards: document.querySelectorAll("#groups .card").length, shows: document.querySelectorAll("#groups .card.show").length,
    count: parseInt(document.querySelector('.stagestop[data-stage="stream"] .stagecount').textContent, 10) }));
  expect(r.cards).toBe(r.shows);
  expect(r.count).toBe(r.shows);
  expect(await page.evaluate(() => { const g = document.querySelector(".stgroups"); return g.scrollWidth <= g.clientWidth + 1; })).toBe(true);   // +1: scrollWidth rounds up, clientWidth rounds down, under the app zoom (a list with no button reads 325 v 324 too); no child passes the row edge
  await page.evaluate(() => setWatchMood("l1"));
  await expect(page.locator("#watchTypeBtn")).toHaveCount(0);
});

test("CAS-2404: the member's choice is remembered (view.watchType)", async ({ page }) => {
  await boot(page, 390, { watchType: "shows" });
  await page.evaluate(() => setWatchMood("me"));
  await expect(page.locator("#watchTypeBtn .tblbl")).toHaveText("Shows");
});

test("CAS-2404: every Watch card has a type icon before its title in the right colour", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { setWatchMood("me"); setWatchStage("stream"); });
  const bad = await page.evaluate(() => [...document.querySelectorAll("#groups .card")].filter(c => {
    const ic = c.querySelector(".title > .titleic"), t = c.querySelector(".title > .titletext");
    if(!ic || !t || !(ic.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)) return true;
    return getComputedStyle(ic).color !== (c.classList.contains("show") ? "rgb(111, 224, 168)" : "rgb(185, 168, 255)");
  }).length);
  expect(bad).toBe(0);
});
