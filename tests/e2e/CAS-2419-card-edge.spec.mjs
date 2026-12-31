// CAS-2419: Watch cards carry a 4px left-edge strip: violet for movies, green for shows; the rest of the border is unchanged.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2419aaaa-0000-4000-8000-000000000001", user_id: "cas2419-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];   // no `medium`: saved before CAS-2419, so Movies
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2419-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2419ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2419-user", email: "cas2419@example.com" }, access_token: "fake" } } }); }),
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
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2419ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  
}


test("CAS-2419: movie cards get a violet 4px left edge, show cards green, top border unchanged", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { oamMutateMood("l1", md => { md.medium = "both"; }); setWatchMood("l1"); });
  await page.waitForFunction(() => document.querySelector(".card.show") && document.querySelector(".card:not(.show)"), null, { timeout: 30_000 });
  const read = (sel) => page.evaluate((s) => {
    const card = document.querySelector(s), cs = getComputedStyle(card), poster = card.querySelector(".poster");
    const c = card.getBoundingClientRect(), p = poster ? poster.getBoundingClientRect() : null;
    return { l: cs.borderLeftColor, w: cs.borderLeftWidth, t: cs.borderTopColor, gap: p ? p.left - c.left : null };
  }, sel);
  const movie = await read(".card:not(.show)"), shw = await read(".card.show");
  expect(movie.l).toBe("rgb(185, 168, 255)");
  // html{zoom:var(--ui-scale)} (1.12) makes Chromium snap the 4px border to whole device pixels, so the computed width
  // reads 3.87px at DPR 3, not exactly 4px; the written value is 4px. Assert it is the 4px strip within that snap.
  expect(parseFloat(movie.w)).toBeGreaterThan(3.5);
  expect(parseFloat(movie.w)).toBeLessThanOrEqual(4);
  expect(shw.l).toBe("rgb(111, 224, 168)");
  expect(parseFloat(shw.w)).toBeGreaterThan(3.5);
  expect(parseFloat(shw.w)).toBeLessThanOrEqual(4);
  expect(movie.t).toBe("rgba(255, 255, 255, 0.22)");
  expect(shw.t).toBe("rgba(255, 255, 255, 0.22)");
  if(movie.gap !== null) expect(movie.gap).toBeGreaterThanOrEqual(4);
  if(shw.gap !== null) expect(shw.gap).toBeGreaterThanOrEqual(4);
});
