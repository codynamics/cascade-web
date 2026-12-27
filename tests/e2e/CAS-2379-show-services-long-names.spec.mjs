// CAS-2379: Shows lists honour My services like movie lists, and a long name takes two lines on the standard-size card.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2379aaaa-0000-4000-8000-000000000001", user_id: "cas2379-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2379-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2379ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2379-user", email: "cas2379@example.com" }, access_token: "fake" } } }); }),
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
const LONG = "The Real Housewives of Rhode Island";
const offer = (service, type = "sub") => [{ service, type, price: null }];
const SHOWS_FIXTURE = [show(1, LONG, { score: 80 }), show(2, "Bravo", { score: 86, offers: offer("Hayu Amazon Channel") }),
  show(3, "Charlie", { score: 84, offers: offer("Apple TV Store", "buy"), status: ["rental"] }),
  show(4, "Delta", { score: 70, offers: [], status: ["upcoming"], latest_season_air_date: "2099-01-01" }),
  show(5, "Echo", { score: 60, offers: offer("Netflix Standard with Ads") })];

async function boot(page, w = 390){
  await page.setViewportSize({ width: w, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 5 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: SHOWS_FIXTURE }));
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2379ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 5 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
}
const setup = (page, on, sub, store = []) => page.evaluate(([on, sub, store]) => {
  prefs.on = on; prefs.sub = new Set(sub); prefs.store = new Set(store);
}, [on, sub, store]);

test("CAS-2379: Shows lists honour My services, Any service, one service and hand-added shows, as movie lists do", async ({ page }) => {
  await boot(page);
  const lists = () => page.evaluate(() => {
    const base = { v2: true, id: "x", name: "X", medium: "shows", find: "genre", people: "", show: "all", sort: "score", styles: [], in: [], out: [], ages: [], svc: null, anySvc: false };
    const t = o => showsListRows({ ...base, ...o }).map(s => s.title).sort();
    return { mine: t({}), any: t({ anySvc: true }), one: t({ svc: "Netflix" }), hand: t({ in: ["tv:2"] }), feed: showsListRows(releasesShowsMood()).map(s => s.title).sort() };
  });
  await setup(page, true, ["Netflix"]);
  let r = await lists();
  expect(r.mine).toEqual(["Delta", "Echo", LONG]);
  expect(r.feed).toEqual(["Delta", "Echo", LONG]);
  expect(r.any).toEqual(["Bravo", "Charlie", "Delta", "Echo", LONG]);
  expect(r.one).toEqual(["Echo", LONG]);
  expect(r.hand).toEqual(["Bravo", "Delta", "Echo", LONG]);
  await setup(page, true, ["Hayu"], ["Apple TV Store"]);
  expect((await lists()).mine).toEqual(["Bravo", "Charlie", "Delta"]);
  await setup(page, false, ["Netflix"]);
  expect((await lists()).mine).toEqual(["Bravo", "Charlie", "Delta", "Echo", LONG]);
  expect(await page.evaluate(() => SUB_SERVICES.includes("Hayu") && STORE_SERVICES.includes("Apple TV Store"))).toBe(true);
});

for (const w of [375, 390, 430]) {
  test(`CAS-2379: a long name shows in full on two lines and the card keeps the standard height at ${w}px`, async ({ page }) => {
    await boot(page, w);
    await setup(page, false, []);
    await page.evaluate(() => { setWatchMood("releases_shows"); setWatchStage("included_streaming"); });
    await expect(page.locator('[id="card-tv:1"]')).toBeVisible();
    const r = await page.evaluate(() => [1, 2].map(n => {
      const c = document.getElementById("card-tv:" + n), t = c.querySelector(".titletext"), cb = c.getBoundingClientRect();
      const q = c.querySelector(".qone .qpub").getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(t);
      return { h: cb.height, lines: new Set([...rg.getClientRects()].map(x => Math.round(x.top))).size,
        cut: t.scrollHeight > t.clientHeight + 2 || t.scrollWidth > t.clientWidth + 1, scoreIn: q.top >= cb.top && q.bottom <= cb.bottom };
    }));
    expect(r[0].lines).toBe(2); expect(r[0].cut).toBe(false); expect(r[0].scoreIn).toBe(true);
    expect(r[1].lines).toBe(1); expect(r[1].cut).toBe(false);
    expect(Math.abs(r[0].h - r[1].h)).toBeLessThanOrEqual(6);
  });
}

test("CAS-2379: a long movie name gets the same two lines", async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const m = MOVIES.find(x => cascadeScore(x) > 0 && x.synopsis && condensedShowsScores(x));
    const list = document.querySelector("#groups");
    list.innerHTML = `<div class="list">${cardHTML({ ...m, title: "The Extremely Long Name of a Movie Here" }, false, { inWatch: true })}${cardHTML({ ...m, title: "Up" }, false, { inWatch: true })}</div>`;
    return [...list.querySelectorAll(".card")].map(c => { c.style.contentVisibility = "visible"; return { two: !!c.querySelector(".ctop.t2"), h: c.getBoundingClientRect().height }; });
  });
  expect(r.map(x => x.two)).toEqual([true, false]);
  expect(Math.abs(r[0].h - r[1].h)).toBeLessThanOrEqual(6);
});
