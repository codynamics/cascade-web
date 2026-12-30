// CAS-2418: the selected status colours its own box; no box inside a box.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2418aaaa-0000-4000-8000-000000000001", user_id: "cas2418-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2418-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2418ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2418-user", email: "cas2418@example.com" }, access_token: "fake" } } }); }),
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

// One stand-in show, so the shows flag turns on without loading the 5 MB show catalogue.
const SHOW = { id: "tv:1", media: "show", tmdb_id: 1, title: "Alpha", year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
  genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }],
  score: 80, trailers: [], status: ["included_streaming"] };
async function boot(page, w){
  await page.setViewportSize({ width: w, height: 844 });
  await page.route(/\/shows\.json(\?|$)/, r => r.fulfill({ json: { file: "catalogue/shows.test.json", hash: "test", count: 1 } }));
  await page.route(/shows\.test\.json/, r => r.fulfill({ json: [SHOW] }));
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2418ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => !!document.querySelector('#watchTop .lbxrow'), null, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
}


test("CAS-2418: selected status colours its own box, the stop inside is bare", async ({ page }) => {
  await boot(page, 390);
  const r = await page.evaluate(() => {
    const on = document.querySelector("#watchTop .stgroups .stagestop.on");
    const box = on.closest(".stgrp.ssolo");
    const sel = getComputedStyle(document.documentElement).getPropertyValue("--sel-bd").trim();
    const probe = document.createElement("i"); probe.style.borderColor = sel; document.body.appendChild(probe);
    const want = getComputedStyle(probe).borderTopColor; probe.remove();
    const cs = getComputedStyle(on), bs = getComputedStyle(box);
    return { want, boxBd: bs.borderTopColor, stopBd: cs.borderTopColor, stopBg: cs.backgroundColor, stopW: cs.borderTopWidth,
      h: Math.round(box.getBoundingClientRect().height) };
  });
  expect(r.boxBd).toBe(r.want);
  expect(r.stopW === "0px" || r.stopBd === "rgba(0, 0, 0, 0)").toBe(true);
  expect(r.stopBg).toBe("rgba(0, 0, 0, 0)");
  expect(r.h).toBeGreaterThan(0);
});
