// CAS-2396: posters stay painted with IntersectionObserver stubbed to never fire (the WebKit failure mode).
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2396aaaa-0000-4000-8000-000000000001", user_id: "cas2396-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const VIEW = { moods: [mk("releases", "Cinema releases"), mk("me", "Me")], mood: "me" };
const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2396-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2396ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2396-user", email: "cas2396@example.com" }, access_token: "fake" } } }); }),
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

test("CAS-2396 AC3: no observeLazyPosters(t.content) remains in app_template.html", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
  expect(src.includes("observeLazyPosters(t.content)")).toBe(false);
});

const off = (...names) => names.map(service => ({ service, type: "sub", price: null }));
const show = (n, title) => ({ id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 1, score: 80,
  poster: `https://image.tmdb.org/t/p/w185/cas2396-${n}.jpg`, seasons: [{ n: 1, air_date: "2024-03-01", offers: off("Netflix") }],
  genres: ["Crime", "Drama"], age_rating: "MA 15+", creators: ["Ann Creator"], cast: ["Bea Actor"], synopsis: "A synopsis.",
  offers: off("Netflix"), trailers: [], status: ["included_streaming"] });
const FIXTURE = [show(1, "Poster Show A"), show(2, "Poster Show B"), show(3, "Poster Show C")];

test("CAS-2396 AC2: Watch posters stay set with IntersectionObserver never firing", async ({ page }) => {
  await page.addInitScript(() => {
    window.IntersectionObserver = class { observe(){} unobserve(){} disconnect(){} takeRecords(){ return []; } };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 3 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: FIXTURE }));
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2396ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 3, null, { timeout: 30_000 });
  await page.evaluate(() => { prefs.on = true; prefs.sub = new Set(["Netflix"]); prefs.store = new Set();
    setWatchMood("releases_shows"); setWatchStage("included_streaming"); });
  await page.waitForSelector("#groups [id^='card-tv:'] .poster", { timeout: 30_000 });
  const firstPosters = () => page.evaluate(() => [...document.querySelectorAll("#groups [id^='card-tv:']")].slice(0, 2)
    .map(r => (r.querySelector(".poster") || {}).style && r.querySelector(".poster").style.backgroundImage || ""));
  const allSet = async () => { const p = await firstPosters(); return p.length === 2 && p.every(b => b.includes("url(")); };
  await expect.poll(allSet).toBe(true);

  // expand the first show card (swap path), poster still set
  await page.evaluate(() => { expandedSet.add("tv:1"); repaintShowCard("tv:1"); });
  await expect.poll(allSet).toBe(true);

  // open + close a list sheet
  await page.evaluate(() => { openWatchSheet(); });
  await page.evaluate(() => closeWatchSheet());
  await expect.poll(allSet).toBe(true);

  // the background repaint path
  await page.evaluate(() => reconcilePatchSettledList());
  await expect.poll(allSet).toBe(true);
});
