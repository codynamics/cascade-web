// CAS-2423: expanded show card season list — Season N lozenges in one divided box, Final tag, score line under the list.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2423aaaa-0000-4000-8000-000000000001", user_id: "cas2423-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2423-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2423ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2423-user", email: "cas2423@example.com" }, access_token: "fake" } } }); }),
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
const show = (n, title, extra) => ({ id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2016-07-15",
  latest_season_air_date: "2022-05-01", status_tmdb: "Ended", show_type: "Scripted", number_of_seasons: 3, score: 85,
  seasons: [{ n: 1, air_date: "2016-07-15", offers: off("Netflix") }, { n: 2, air_date: "2017-10-27", offers: off("Netflix") }, { n: 3, air_date: "2022-05-01", offers: off("Netflix") }],
  genres: ["Drama"], age_rating: "MA 15+", creators: ["Ann Creator"], cast: ["Bea Actor"], synopsis: "A synopsis.",
  offers: off("Netflix"), trailers: [], status: ["included_streaming"], ...extra });
const FIXTURE = [show(1, "Ended Show"), show(2, "Returning Show", { status_tmdb: "Returning Series" })];

async function boot(page){
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 2 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: FIXTURE }));
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2423ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 2 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  await page.evaluate(() => { prefs.on = true; prefs.sub = new Set(["Netflix"]); prefs.store = new Set();
    setWatchMood("releases_shows"); setWatchStage("included_streaming"); });
}
const open = (page, id) => page.evaluate(id => { expandedSet.add(id); repaintShowCard(id); }, id);

test("CAS-2423: Ended show — no header lozenge, 3 'Season N' rows, only the top has Final, score line after the list", async ({ page }) => {
  await boot(page);
  const closed = await page.locator('[id="card-tv:1"] .seasonchip').first().textContent();
  expect(closed).toBe("Season 3 · May 2022");
  await open(page, "tv:1");
  const card = page.locator('[id="card-tv:1"]');
  await expect(card.locator(".showinfo .seasonchip")).toHaveCount(0);
  const rows = card.locator(".srow");
  await expect(rows).toHaveCount(3);
  const r = await rows.evaluateAll(rs => rs.map(x => ({ chip: x.querySelector(".seasonchip").textContent, fin: !!x.querySelector(".sfinal"), t: x.textContent })));
  r.forEach(x => expect(x.chip.startsWith("Season ")).toBe(true));
  expect(r.map(x => x.fin)).toEqual([true, false, false]);
  r.forEach(x => expect(/\bS\d+\b/.test(x.t)).toBe(false));
  const after = await card.evaluate(c => { const l = c.querySelector(".srows"), t = c.querySelector(".showscoretext .qonetext");
    return !!t && !!(l.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING); });
  expect(after).toBe(true);
});

test("CAS-2423: Returning show — no row has a Final tag", async ({ page }) => {
  await boot(page);
  await open(page, "tv:2");
  await expect(page.locator('[id="card-tv:2"] .srow')).toHaveCount(3);
  await expect(page.locator('[id="card-tv:2"] .srow .sfinal')).toHaveCount(0);
});
