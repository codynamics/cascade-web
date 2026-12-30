// CAS-2368: the Watch top: Releases and My lists slide sideways as ONE row, boxes included, and every status name stays on one line
// at one shared font size on every phone width and text size.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2368aaaa-0000-4000-8000-000000000001", user_id: "cas2368-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2368-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2368ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2368-user", email: "cas2368@example.com" }, access_token: "fake" } } }); }),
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
    resolveFnName: "__cas2368ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => !!document.querySelector('#watchTop .lbxrow'), null, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
}

test("CAS-2368: both list boxes scroll together in the one row", async ({ page }) => {
  await boot(page, 390);
  const r = await page.evaluate(() => {
    const row = document.querySelector("#watchTop .moodrow"), x = q => row.querySelector(q).getBoundingClientRect().left;
    const inner = [...row.querySelectorAll(".stsegs")].map(e => e.scrollWidth - e.clientWidth);
    row.scrollLeft = 0; const a = [x(".lrel"), x(".lmine")];
    row.scrollLeft = 120; const b = [x(".lrel"), x(".lmine")];
    // CAS-2406: My lists is now the first box (CAS-2402), so + List is no longer at the far end: scroll it into view
    row.scrollLeft = 0;
    const rr0 = row.getBoundingClientRect(), add0 = row.querySelector("#moodAddBtn").getBoundingClientRect();
    row.scrollLeft = Math.max(0, add0.right - rr0.right);
    const add = row.querySelector("#moodAddBtn").getBoundingClientRect(), rr = row.getBoundingClientRect();
    return { rows: document.querySelectorAll("#watchTop .moodrow").length, over: row.scrollWidth - row.clientWidth, inner,
      moved: [a[0] - b[0], a[1] - b[1]], addVisible: add.right <= rr.right + 1 && add.left >= rr.left };
  });
  expect(r.rows).toBe(1);
  expect(r.over).toBeGreaterThan(120);
  for (const o of r.inner) expect(o).toBeLessThanOrEqual(1);      // neither box scrolls on its own
  expect(r.moved[0]).toBeGreaterThan(100);
  expect(Math.abs(r.moved[0] - r.moved[1])).toBeLessThan(1);
  expect(r.addVisible).toBe(true);
});

test("CAS-2368: selecting a list keeps it in view, and Releases scrolls back", async ({ page }) => {
  await boot(page, 390);
  for (const id of ["l3", "releases", "releases_shows", "l2"]) {
    await page.evaluate(i => setWatchMood(i), id);
    const ok = await page.evaluate(i => {
      const row = document.querySelector("#watchTop .moodrow").getBoundingClientRect();
      const c = document.querySelector(`#watchTop .moodchip[data-mood="${i}"]`), r = c.getBoundingClientRect();
      return c.classList.contains("on") && r.left >= row.left - 1 && r.right <= row.right + 1;
    }, id);
    expect(ok, id).toBe(true);
  }
});

test("CAS-2368: the selected list is fully inside the row at every phone width", async ({ page }) => {
  await boot(page, 390);
  const cut = [];
  for (let w = 320; w <= 430; w += 10) {
    await page.setViewportSize({ width: w, height: 844 });
    await page.waitForTimeout(60);
    for (const id of ["l3", "releases", "l2", "l1"]) {
      await page.evaluate(i => setWatchMood(i), id);
      const over = await page.evaluate(i => {
        const row = document.querySelector("#watchTop .moodrow").getBoundingClientRect();
        const r = document.querySelector(`#watchTop .moodchip[data-mood="${i}"]`).getBoundingClientRect();
        return Math.max(r.right - row.right, row.left - r.left);
      }, id);
      if (over > 1) cut.push([w, id, over]);
    }
  }
  expect(cut).toEqual([]);
});

test("CAS-2368: hold and drag still reorders My lists, with Releases never moved", async ({ page }) => {
  await boot(page, 390);
  await page.evaluate(() => setWatchMood("l1"));
  // CAS-2406: My lists comes first now, so a fixed scroll of 200 hid l1; centre l1 and l2 in the row instead
  await page.evaluate(() => {
    const row = document.querySelector("#watchTop .moodrow"), rr = row.getBoundingClientRect();
    const r1 = row.querySelector('.moodchip[data-mood="l1"]').getBoundingClientRect(), r2 = row.querySelector('.moodchip[data-mood="l2"]').getBoundingClientRect();
    row.scrollLeft += ((r1.left + r2.right) / 2) - ((rr.left + rr.right) / 2);
  });
  const box = id => page.locator(`#watchTop .moodchip[data-mood="${id}"]`).boundingBox();
  const a = await box("l1"), b = await box("l2");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.move(b.x + b.width / 2 + 12, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(await page.evaluate(() => watchMoods.map(m => m.id))).toEqual(["releases", "me", "l2", "l1", "l3"]);
});

for (const w of [320, 360, 375, 390, 402, 430]) {
  test(`CAS-2368: status names: one line, one size, inside their buttons at ${w}px`, async ({ page }) => {
    await boot(page, w);
    for (const scale of [1.12, 1.6]) {
      await page.evaluate(s => document.documentElement.style.setProperty("--ui-scale", String(s)), scale);
      // polled: the names are re-fitted when the browser reports the new width or a late font
      await expect(async () => {
        const r = await page.evaluate(() => [...document.querySelectorAll("#watchTop .stagestop")].map(b => {
          const n = b.querySelector(".stagename"), rg = document.createRange(); rg.selectNodeContents(n);
          const nb = n.getBoundingClientRect(), bb = b.getBoundingClientRect();
          return { t: n.textContent, lines: new Set([...rg.getClientRects()].map(x => Math.round(x.top))).size,
            size: parseFloat(getComputedStyle(n).fontSize), inside: nb.left >= bb.left - .5 && nb.right <= bb.right + .5 };
        }));
        expect(r.length).toBe(4);
        expect(new Set(r.map(x => x.size)).size).toBe(1);
        for (const x of r) { expect(x.lines, x.t).toBe(1); expect(x.inside, x.t).toBe(true); }
      }).toPass({ timeout: 5_000 });
    }
  });
}
