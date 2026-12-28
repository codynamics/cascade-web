// CAS-2389: Watch top — list icons coloured by medium, Train Cascade in its own Training box.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2389aaaa-0000-4000-8000-000000000001", user_id: "cas2389-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2389-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2389ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2389-user", email: "cas2389@example.com" }, access_token: "fake" } } }); }),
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
    resolveFnName: "__cas2389ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => !!document.querySelector('#watchTop .lbxrow'), null, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
}


test("CAS-2389 AC1: icon colours by medium, three plain boxes, Train Cascade in the third", async ({ page }) => {
  await boot(page, 390);
  await page.evaluate(() => { window.trainAvailable = () => true; render(); });
  await page.waitForSelector("#watchTop .lbox.ltrain");
  const r = await page.evaluate(() => {
    const cs = (e, p) => getComputedStyle(e)[p];
    const boxes = [...document.querySelectorAll("#watchTop .lbox")];
    const mv = document.querySelector('#watchTop [data-medium=movies] .lsticon'), sh = document.querySelector('#watchTop [data-medium=shows] .lsticon');
    const chips = [...document.querySelectorAll('#watchTop .lstop')];
    return { mv: cs(mv, "color"), sh: cs(sh, "color"),
      labels: boxes.map(b => b.querySelector(".stgrplbl").textContent),
      trainIn: boxes.map(b => !!b.querySelector(".moodchip.train")),
      plusIn: boxes.map(b => !!b.querySelector("#moodAddBtn")),
      border: boxes.map(b => cs(b, "borderColor")), bg: boxes.map(b => cs(b, "backgroundColor")),
      chipColors: [...new Set(chips.filter(c => !c.classList.contains("on")).map(c => cs(c, "color")))] };
  });
  expect(r.mv).toBe("rgb(185, 168, 255)");
  expect(r.sh).toBe("rgb(111, 224, 168)");
  expect(r.labels).toEqual(["Releases", "My lists", "Training"]);
  expect(r.trainIn).toEqual([false, false, true]);
  expect(r.plusIn).toEqual([false, true, false]);
  expect(new Set(r.border).size).toBe(1);
  expect(new Set(r.bg).size).toBe(1);
  expect(r.chipColors.length).toBe(1);   // chip text is not coloured by type
});

test("CAS-2389 AC2: scrolled to the end, the Training box is fully in view", async ({ page }) => {
  await boot(page, 390);
  await page.evaluate(() => { window.trainAvailable = () => true; render(); });
  await page.waitForSelector("#watchTop .lbox.ltrain");
  const ok = await page.evaluate(() => {
    const row = document.querySelector("#watchTop .moodrow"); row.scrollLeft = 99999;
    const b = document.querySelector("#watchTop .lbox.ltrain").getBoundingClientRect(), rr = row.getBoundingClientRect();
    return b.right <= rr.right + 1 && b.left >= rr.left;
  });
  expect(ok).toBe(true);
});
