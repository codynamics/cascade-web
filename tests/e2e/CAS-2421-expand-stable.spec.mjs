// CAS-2421: expanding a card keeps the closed card's header (poster, type icon, title, age rating, genre line, score box) in place.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2421aaaa-0000-4000-8000-000000000001", user_id: "cas2421-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2421-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2421ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2421-user", email: "cas2421@example.com" }, access_token: "fake" } } }); }),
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
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2421ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  await page.evaluate(() => { oneAgentCriteria().combo = { "Crime|Drama": 9, "Animation|Action": -8 }; setWatchMood("releases_shows"); });
  await expect(page.locator('[id="card-tv:1"]')).toBeVisible();
}


const SEL = { poster: ".poster", icon: ".titleic", title: ".titletext", cert: ".cert", meta: ".metaline", score: ".qone, .qscore" };
const measure = (id) => {
  const c = document.getElementById(id), cb = c.getBoundingClientRect(), out = {};
  for (const [k, q] of Object.entries({ poster: ".poster", icon: ".titleic", title: ".titletext", cert: ".cert", meta: ".metaline", score: ".qone, .qscore" })) {
    const e = c.querySelector(q); if (!e) { out[k] = null; continue; }
    const b = e.getBoundingClientRect(); out[k] = { left: b.left - cb.left, top: b.top - cb.top, width: b.width, border: getComputedStyle(e).borderStyle };
  }
  out.headBottom = c.querySelector(".ctop .metaline").getBoundingClientRect().bottom - cb.top;
  return out;
};

for (const kind of ["movie", "show"]) {
  test(`CAS-2421: expanding a ${kind} card does not move or restyle its header`, async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      const list = document.querySelector('[id="card-tv:1"]').parentElement;
      const film = MOVIES.find(m => cascadeScore(m) > 0 && m.synopsis && m.synopsis.length > 150 && m.title.length < 12 && condensedShowsScores(m) && scaleBadge(m));
      list.insertAdjacentHTML("afterbegin", cardHTML(film, false, { inWatch: true }));
      list.querySelectorAll(".card").forEach(c => { c.style.contentVisibility = "visible"; });
      window.__film = film; return null;
    });
    const cid = await page.evaluate((kind) => kind === "movie" ? "card-" + window.__film.tmdb_id : "card-tv:1", kind);
    const closed = await page.evaluate(measure, cid);
    await page.evaluate((cid) => { const c = document.getElementById(cid); c.classList.add("expanded"); c.style.contentVisibility = "visible"; }, cid);
    await page.waitForTimeout(600);
    const open = await page.evaluate(measure, cid);
    for (const k of Object.keys(SEL)) {
      if (!closed[k]) continue;
      expect(open[k], k + " exists expanded").toBeTruthy();
      for (const d of ["left", "top", "width"]) expect(Math.abs(open[k][d] - closed[k][d]), `${kind} ${k}.${d} closed ${closed[k][d]} open ${open[k][d]}`).toBeLessThanOrEqual(1);
    }
    expect(open.cert && open.cert.border).toBe(closed.cert && closed.cert.border);
    // expanded-only blocks sit below the header
    const below = await page.evaluate((cid) => {
      const c = document.getElementById(cid), hb = c.querySelector(".ctop .metaline").getBoundingClientRect().bottom;
      return [".r-money", ".expand"].map(q => { const e = c.querySelector(q); return e ? e.getBoundingClientRect().top >= hb - 1 : true; });
    }, cid);
    expect(below.every(Boolean)).toBe(true);
  });
}
