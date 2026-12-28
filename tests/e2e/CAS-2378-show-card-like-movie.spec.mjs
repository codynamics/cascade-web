// CAS-2378: a show card is laid out like a movie card. Its score box is on the card (it used to be drawn below it, behind
// the next one), the score is taste-adjusted, series info has its own row, and the star is per list.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2378aaaa-0000-4000-8000-000000000001", user_id: "cas2378-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2378-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2378ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2378-user", email: "cas2378@example.com" }, access_token: "fake" } } }); }),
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
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2378ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  await page.evaluate(() => { oneAgentCriteria().combo = { "Crime|Drama": 9, "Animation|Action": -8 }; setWatchMood("releases_shows"); });
  await expect(page.locator('[id="card-tv:1"]')).toBeVisible();
}

for (const w of [320, 390, 430]) {
  test(`CAS-2378: score, synopsis and series row sit on the card in the movie card's places at ${w}px`, async ({ page }) => {
    await boot(page, w);
    const r = await page.evaluate(() => {
      const list = document.querySelector('[id="card-tv:1"]').parentElement;
      const film = MOVIES.find(m => cascadeScore(m) > 0 && m.synopsis && m.synopsis.length > 150 && m.title.length < 12 && condensedShowsScores(m) && scaleBadge(m));
      list.insertAdjacentHTML("afterbegin", cardHTML(film, false, { inWatch: true }));
      list.querySelectorAll(".card").forEach(c => { c.style.contentVisibility = "visible"; });
      const rows = c => [".title", ".metaline", ".synopsis", ".r-scores", ".bandw", ".actions"].map(q => {
        const b = c.querySelector(q).getBoundingClientRect(); return b.top - c.getBoundingClientRect().top; });
      const shows = [1, 2, 3, 4].map(n => document.getElementById("card-tv:" + n));
      return { film: rows(list.firstElementChild), filmH: list.firstElementChild.getBoundingClientRect().height,
        shows: shows.map(c => { const cb = c.getBoundingClientRect(), q = c.querySelector(".qone .qpub").getBoundingClientRect(),
          hit = c.querySelector(".synopsis").getBoundingClientRect();
          return { rows: rows(c), h: cb.height, scoreIn: q.top >= cb.top && q.bottom <= cb.bottom && q.right <= cb.right,
            box: c.querySelector(".qone").textContent, syn: hit.height > 0, info: [...c.querySelector(".showinfo").children].map(e => e.textContent.replace(/ · .*$/, "")),
            meta: c.querySelector(".metaline").textContent, buttons: c.querySelectorAll(".actions > .ctl").length }; }) };
    });
    expect(r.shows.map(s => s.box)).toEqual(["89▲9", "78▼8", "84SCORE", "–SCORE"]);
    expect(r.shows.map(s => s.info)).toEqual([["Season 2", "Returning hit"], ["Season 2", "Returning hit"], ["Season 2", "Ended"], ["Season 2"]]);
    expect(r.shows[0].meta).toBe("Crime, Drama");
    for (const s of r.shows) {
      expect(s.scoreIn).toBe(true); expect(s.syn).toBe(true); expect(s.buttons).toBe(3);
      if (w < 375) continue;   // on the narrowest phones the badge may take a second line, as a movie's can
      s.rows.forEach((y, i) => expect(Math.abs(y - r.film[i]), `row ${i}`).toBeLessThanOrEqual(3));
    }
  });
}

test("CAS-2378: a Shows list is ordered by the score on the card; the open card explains it for a show", async ({ page }) => {
  await boot(page);
  const order = await page.evaluate(() => showsSortRows(SHOWS, { id: "x", medium: "shows", sort: "score", styles: [] }).map(s => s.title));
  expect(order).toEqual(["Alpha", "Charlie", "Bravo", "Delta"]);
  await page.locator('[id="card-tv:1"] .synopsis').click();
  await expect(page.locator('[id="card-tv:1"] .qonetext')).toHaveText("Public score 80. This show has been adjusted +9 to 89 based on your ratings of this type of show.");
  const below = await page.evaluate(() => { const c = document.getElementById("card-tv:1");
    return c.querySelector(".incard").getBoundingClientRect().top >= c.querySelector(".showinfo").getBoundingClientRect().bottom; });
  expect(below).toBe(true);
});

test("CAS-2378: starring a show stars that show only, leads its list, and survives a reload of the saved view", async ({ page }) => {
  await boot(page);
  await page.locator('[id="card-tv:3"] .bandstar').click();
  const r = await page.evaluate(() => {
    const saved = JSON.parse(JSON.stringify(starsPatch()));
    starsAdoptView(saved);
    return { saved, on: isStarred("tv:3", "releases_shows"), film: isStarred(3, "releases_shows") };
  });
  expect(r.saved.starredBy.releases_shows).toEqual(["tv:3"]);
  expect(r.saved.starred).toEqual([]);   // the older app builds only understand movie numbers here
  expect(r.on).toBe(true); expect(r.film).toBe(false);
  await page.evaluate(() => setWatchMood("releases"));   // a star takes the lead the next time the list is opened
  await page.evaluate(() => setWatchMood("releases_shows"));
  await expect(page.locator("#groups .card.show").first()).toHaveAttribute("id", "card-tv:3");
});
