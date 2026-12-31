// CAS-2420: one left/right edge down the app: nav, Watch top, section bar and cards share the --edge gutter (5px).
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2420aaaa-0000-4000-8000-000000000001", user_id: "cas2420-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };
const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2420-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2420ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2420-user", email: "cas2420@example.com" }, access_token: "fake" } } }); }),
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
  creators: ["Ann Creator"], cast: ["Bea Actor"], synopsis: "A synopsis.",
  offers: [{ service: "Netflix", type: "sub", price: null }], trailers: [], status: ["included_streaming"], ...extra });
const SHOWS_FIXTURE = [show(1, "Alpha", { score: 80 }), show(2, "Bravo", { score: 86 }), show(3, "Charlie", { score: 84 }), show(4, "Delta", { score: 70 })];

async function boot(page){
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 4 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: SHOWS_FIXTURE }));
  await page.setViewportSize({ width: 390, height: 844 });
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2420ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  await page.evaluate(() => { oamMutateMood("l1", md => { md.medium = "both"; }); setWatchMood("l1"); });
  await page.waitForFunction(() => !!document.querySelector("#groups .card"), null, { timeout: 30_000 });
}
const edges = (page, sels) => page.evaluate((ss) => ss.map(s => {
  const el = document.querySelector(s); if(!el) return { s, missing: true };
  const r = el.getBoundingClientRect(); return { s, left: r.left, right: r.right };
}), sels);

test("CAS-2420: Watch top, section bar and cards share one left and right edge", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  const r = await edges(page, ["#cascadeLine", ".lbxrow", ".stgroups", "#groups .group .grouphead", "#groups .card"]);
  // The nav row: the brand sits at the left, the nav buttons at the right — the row's outermost controls are the edges.
  const nav = await page.evaluate(() => {
    const rs = [...document.querySelectorAll("header .brandrow > *")].map(e => e.getBoundingClientRect()).filter(b => b.width > 0);
    return { s: "nav row", left: Math.min(...rs.map(b => b.left)), right: Math.max(...rs.map(b => b.right)) };
  });
  const lbox = await edges(page, [".lbox"]);
  expect(Math.abs(lbox[0].left - r[1].left)).toBeLessThanOrEqual(1);
  const present = [nav, ...r.filter(x => !x.missing)];
  expect(present.find(x => x.s === "#groups .card")).toBeTruthy();
  expect(present.find(x => x.s === ".stgroups")).toBeTruthy();
  for(const x of present){
    expect(Math.abs(x.left - present[0].left), JSON.stringify(present)).toBeLessThanOrEqual(1);
    expect(Math.abs(x.right - present[0].right), x.s + " right").toBeLessThanOrEqual(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("CAS-2420: Database search bar and first result card share an edge", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => openFindScreen());
  await page.waitForFunction(() => !!document.querySelector("#findScreen.open #findList .card"), null, { timeout: 30_000 });
  const r = await edges(page, ["#findSearchWrap", "#findList .card"]);
  expect(r.every(x => !x.missing)).toBe(true);
  expect(Math.abs(r[0].left - r[1].left), JSON.stringify(r)).toBeLessThanOrEqual(1);
  expect(Math.abs(r[0].right - r[1].right)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
