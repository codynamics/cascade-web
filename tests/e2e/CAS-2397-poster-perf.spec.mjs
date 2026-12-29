// CAS-2397: observeLazyPosters on 1,300 cards is one cheap pass (reads all rects, then writes), not a layout per tile.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2397aaaa-0000-4000-8000-000000000001", user_id: "cas2397-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const VIEW = { moods: [mk("releases", "Cinema releases"), mk("me", "Me")], mood: "me" };
const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2397-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2397ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2397-user", email: "cas2397@example.com" }, access_token: "fake" } } }); }),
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

const off = (...names) => names.map(service => ({ service, type: "sub", price: null }));
const show = (n, title) => ({ id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 1, score: 80,
  poster: `https://image.tmdb.org/t/p/w185/cas2397-${n}.jpg`, seasons: [{ n: 1, air_date: "2024-03-01", offers: off("Netflix") }],
  genres: ["Crime", "Drama"], age_rating: "MA 15+", creators: ["Ann Creator"], cast: ["Bea Actor"], synopsis: "A synopsis.",
  offers: off("Netflix"), trailers: [], status: ["included_streaming"] });
const FIXTURE = [show(1, "Poster Show A"), show(2, "Poster Show B"), show(3, "Poster Show C")];

test("CAS-2397 AC1: observeLazyPosters on 1,300 cards is fast and paints the visible poster", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 3 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: FIXTURE }));
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2397ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 3, null, { timeout: 30_000 });
  await page.evaluate(() => { prefs.on = true; prefs.sub = new Set(["Netflix"]); prefs.store = new Set();
    setWatchMood("releases_shows"); setWatchStage("included_streaming"); });
  await page.waitForSelector("#groups [id^='card-tv:'] .poster", { timeout: 30_000 });
  const res = await page.evaluate(async () => {
    const g = document.getElementById("groups");
    const tpl = g.querySelector("[id^='card-tv:']");
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 1300; i++) {
      const c = tpl.cloneNode(true);
      c.id = "card-clone-" + i;
      const p = c.querySelector(".poster");
      p.style.backgroundImage = "";
      p.dataset.lazybg = "https://image.tmdb.org/t/p/w185/cas2397-" + i + ".jpg";
      frag.appendChild(c);
    }
    g.insertBefore(frag, g.firstChild);
    // Settle layout for the freshly inserted cards first, so the timer measures observeLazyPosters + the safety-net
    // pass, not the one-off layout of 1,300 new cards (CI run 52486304572 read ~1.9s with that inside the timer).
    void g.offsetHeight;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const t0 = performance.now();
    observeLazyPosters(g);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const ms = performance.now() - t0;
    const first = g.querySelector("[id^='card-clone-0'] .poster");
    return { ms, bg: first.style.backgroundImage };
  });
  expect(res.ms).toBeLessThan(400);
  expect(res.bg).not.toBe("");
});
