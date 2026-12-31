// CAS-2381: Shows lists honour My services like movie lists, and a long name takes two lines on the standard-size card.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2381aaaa-0000-4000-8000-000000000001", user_id: "cas2381-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2381-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2381ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2381-user", email: "cas2381@example.com" }, access_token: "fake" } } }); }),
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
const show = (n, title, extra) => ({ id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2, score: 80,
  seasons: [{ n: 1, air_date: "2022-03-01", offers: off("Stan") }, { n: 2, air_date: "2024-03-01", offers: off("Netflix") }],
  genres: ["Crime", "Drama"], age_rating: "MA 15+", creators: ["Ann Creator"], cast: ["Bea Actor"], synopsis: "A synopsis.",
  offers: off("Netflix"), trailers: [], status: ["included_streaming"], ...extra });
const FIXTURE = [show(1, "Split Show"),
  show(2, "Plain Show", { seasons: [{ n: 1, air_date: "2022-03-01" }, { n: 2, air_date: "2024-03-01" }] }),
  show(3, "Busy Show", { seasons: [{ n: 1, air_date: "2022-03-01", offers: off("Netflix", "Stan", "Disney+", "Prime Video") },
    { n: 2, air_date: "2024-03-01", offers: [] }, { n: 3, air_date: null }] })];

async function boot(page){
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 3 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: FIXTURE }));
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2381ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 3 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
}
const setup = (page, sub) => page.evaluate(sub => { prefs.on = true; prefs.sub = new Set(sub); prefs.store = new Set(); }, sub);
const feed = page => page.evaluate(() => { setWatchMood("releases_shows"); setWatchStage("included_streaming");
  return showsListRows(releasesShowsMood()).map(s => s.title).sort(); });
const open = (page, id) => page.evaluate(id => { expandedSet.add(id); repaintShowCard(id); }, id);

test("CAS-2381: a show lists on My services when any season is on them; rows are newest first, mine green, others lighter", async ({ page }) => {
  await boot(page);
  await setup(page, ["Netflix"]);
  expect(await feed(page)).toContain("Split Show");
  await expect(page.locator('[id="card-tv:1"]')).toBeVisible();
  await open(page, "tv:1");
  const card = page.locator('[id="card-tv:1"]');
  expect(await card.locator(".srow").evaluateAll(r => r.map(x => x.dataset.s))).toEqual(["2", "1"]);
  await expect(card.locator('.srow[data-s="2"] .slz.mine')).toHaveText("\u2713 Netflix");
  await expect(card.locator('.srow[data-s="1"] .slz.other')).toHaveText("Stan");
  await expect(card.locator(".srow").first().locator(".seasonchip")).toHaveText(/^Season 2 \u00b7 Mar 2024$/);
});

test("CAS-2381: with only Disney+ the split show is not in Releases \u00b7 Shows", async ({ page }) => {
  await boot(page);
  await setup(page, ["Disney+"]);
  expect(await feed(page)).not.toContain("Split Show");
});

test("CAS-2381: on a list whose own service is Stan, the Stan season is mine", async ({ page }) => {
  await boot(page);
  await setup(page, ["Netflix"]);
  await feed(page);
  await page.evaluate(() => { const base = currentOamMood(); window.currentOamMood = () => ({ ...base, svc: "Stan", svcMine: false, svcOthers: false, svcPicks: ["Stan"] }); expandedSet.add("tv:1"); repaintShowCard("tv:1"); });
  await expect(page.locator('[id="card-tv:1"] .srow[data-s="1"] .slz.mine')).toHaveText("\u2713 Stan");
});

test("CAS-2381: a show with no season offers behaves as before", async ({ page }) => {
  await boot(page);
  await setup(page, ["Netflix"]);
  expect(await feed(page)).toContain("Plain Show");
  await setup(page, ["Disney+"]);
  expect(await feed(page)).not.toContain("Plain Show");
});

test("CAS-2381: at 390px no season row overflows, including 4 services, Not streaming and TBA", async ({ page }) => {
  await boot(page);
  await setup(page, ["Netflix"]);
  await feed(page);
  await open(page, "tv:3");
  const r = await page.evaluate(() => [...document.querySelectorAll('[id="card-tv:3"] .srow')].map(x => ({ s: x.dataset.s, ok: x.scrollWidth <= x.clientWidth + 1, t: x.textContent })));
  expect(r.map(x => x.s)).toEqual(["3", "2", "1"]);
  r.forEach(x => expect(x.ok, x.t).toBe(true));
  expect(r[0].t).toContain("TBA"); expect(r[1].t).toContain("Not streaming"); expect(r[2].t).toContain("Prime Video");
});
