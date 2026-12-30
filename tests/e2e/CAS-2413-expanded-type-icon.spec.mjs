// CAS-2413: the expanded card keeps the type icon inline before the title (no line of its own, cert and score box stay put),
// and a show with no season offers shows its show-level services on each aired season row.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2413aaaa-0000-4000-8000-000000000001", user_id: "cas2413-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const G = ["Action", "Drama", "Comedy"];
const MOODS = [mk("releases", "Cinema releases"), ...["Me", "Partner", "Family", "Weekend"].map((n, i) => ({ ...mk(i ? "l" + i : "me", n), styles: G }))];
const VIEW = { moods: MOODS, mood: "me" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2413-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2413ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2413-user", email: "cas2413@example.com" }, access_token: "fake" } } }); }),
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
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2413ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS.length === 4 && !!document.querySelector("#watchTop .lbxrow"), null, { timeout: 30_000 });
  await page.evaluate(() => { oneAgentCriteria().combo = { "Crime|Drama": 9, "Animation|Action": -8 }; setWatchMood("releases_shows"); });
  await expect(page.locator('[id="card-tv:1"]')).toBeVisible();
}


test("CAS-2413: expanded show and movie cards carry the type icon on the first line of the title, cert beside it", async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const list = document.querySelector('[id="card-tv:1"]').parentElement;
    const film = MOVIES.find(m => m.title.length < 14 && m.age_rating);
    expandedSet.add("tv:1"); expandedSet.add(film.id);
    list.insertAdjacentHTML("afterbegin", showCardHTML(SHOWS.find(s => s.id === "tv:1"), true, true) + cardHTML(film, true, { inWatch: true }));
    const out = [];
    for (const c of [list.children[0], list.children[1]]) {
      c.classList.add("expanded"); c.style.contentVisibility = "visible";
      const ic = c.querySelector(".titleic").getBoundingClientRect(), tt = c.querySelector(".titletext"), cert = c.querySelector(".cert");
      const range = document.createRange(); range.selectNodeContents(tt);
      const first = range.getClientRects()[0], t = tt.getBoundingClientRect();
      const cr = cert ? cert.getBoundingClientRect() : null;
      out.push({ iconY: ic.top + ic.height / 2, top: t.top, firstBottom: first.bottom,
        certSameLine: cr ? (cr.top + cr.height / 2 >= t.top && cr.top + cr.height / 2 <= first.bottom + 2) : true,
        order: [...c.querySelector(".title").children].map(e => e.className.split(" ")[0]).filter(x => x !== "fixturebadge") });
    }
    return out;
  });
  for (const [i, c] of r.entries()) {
    expect(c.iconY).toBeGreaterThanOrEqual(c.top); expect(c.iconY).toBeLessThanOrEqual(c.firstBottom);
    if (i === 0) expect(c.certSameLine).toBe(true);   // the short show title leaves room for the age rating beside it
    expect(c.order.slice(0, 2)).toEqual(["titleic", "titletext"]);
    expect(c.order.filter(x => x === "titleic")).toHaveLength(1);   // one icon, no extra element on its own
  }
});

test("CAS-2413: a show with show-level offers and no season offers shows them on its aired season rows", async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const m = { ...SHOWS.find(s => s.id === "tv:1"), offers: [{ service: "Netflix", type: "sub", price: null }],
      seasons: [{ n: 1, air_date: "2022-03-01" }] };
    const d = document.createElement("div"); d.innerHTML = showSeasonRowsHTML(m, null);
    return [...d.querySelectorAll(".srow")].map(x => x.textContent.replace(/\s+/g, " ").trim());
  });
  expect(r).toHaveLength(1);
  expect(r[0]).toContain("Netflix");
});
