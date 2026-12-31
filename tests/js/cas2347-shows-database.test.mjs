// CAS-2347: TV shows behind the shows_enabled flag — the separate SHOWS array and titleById, Database as one search
// across movies and shows (TYPE chips, MOVIE/SHOW tags, the count line), and the show card (no Budget/Gross/dot
// trail, a Progress button with its five states in order).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, extra = {}){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2024-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 3, number_of_episodes: 24, genres: ["Drama"], age_rating: "MA15+", creators: ["Ann Creator"],
    cast: ["Bea Actor"], seasons: [{ n: 1, air_date: "2022-03-01", episode_count: 8 }, { n: 2, air_date: "2023-03-01", episode_count: 8 },
      { n: 3, air_date: "2024-03-01", episode_count: 8 }, { n: 4, air_date: null, episode_count: null }],
    offers: [{ service: "Netflix", type: "sub", price: null }], score: 84, trailers: [], status: ["included_streaming"], ...extra };
}
const rhShows = () => [show(101, "The Real Housewives of Sydney"), show(102, "Real Housewives of Beverly Hills"), show(103, "Quiet Show")];

function fakeClient(value){
  return { from(){ const b = { select(){ return b; }, in(){ return b; },
    then(res, rej){ return Promise.resolve({ data: [{ key: "shows_enabled", value }], error: null }).then(res, rej); } }; return b; } };
}
function signIn(E, client){ const a = E.CascadeAuth; a.enabled = true; a.client = client; a.session = { user: { id: "cas2347-user" } }; }
function signOut(E){ const a = E.CascadeAuth; a.enabled = false; a.client = null; a.session = null; }

test("CAS-2347 AC1: shows_enabled=false makes no request for shows.json and Database has no TYPE row", async () => {
  const E = loadEngine();
  const urls = [];
  E.window.fetch = async (u) => { urls.push(String(u)); throw new Error("no network"); };
  signIn(E, fakeClient(false));
  try{ await E.CascadePersistence.checkBuildGate(); await new Promise(r => setTimeout(r, 5)); } finally { signOut(E); }
  assert.equal(E.SHOWS_ENABLED, false);
  assert.equal(urls.some(u => u.includes("shows.json")), false, "no shows.json request with the flag off");
  assert.equal(E.findTypeHTML(), "", "no TYPE row with the flag off");
  assert.equal(E.findSortedRows().filter(r => r.media === "show").length, 0);
});

test("CAS-2347: shows_enabled=true fetches the pointer then the hashed file into SHOWS, never into MOVIES", async () => {
  const E = loadEngine();
  const before = E.MOVIES.length, urls = [];
  E.window.fetch = async (u) => {
    urls.push(String(u));
    if(String(u) === "shows.json") return { ok: true, json: async () => ({ file: "catalogue/shows.abc.json", hash: "abc" }) };
    if(String(u) === "catalogue/shows.abc.json") return { ok: true, json: async () => rhShows() };
    throw new Error("unexpected " + u);
  };
  signIn(E, fakeClient(true));
  try{ await E.CascadePersistence.checkBuildGate(); await new Promise(r => setTimeout(r, 20)); } finally { signOut(E); }
  assert.deepEqual(Array.from(urls.slice(0, 2)), ["shows.json", "catalogue/shows.abc.json"]);
  assert.equal(E.SHOWS.length, 3);
  assert.equal(E.MOVIES.length, before, "shows are never merged into MOVIES");
});

test("CAS-2347 AC3: titleById('tv:123') is the show and titleById('123') is the film when both exist", () => {
  const E = loadEngine();
  const film = E.MOVIES[0];
  E.SHOWS = [show(film.tmdb_id, "Same Number Show")];
  assert.equal(E.titleById(`tv:${film.tmdb_id}`).title, "Same Number Show");
  assert.equal(E.titleById(String(film.tmdb_id)), film);
  assert.equal(E.titleById(film.tmdb_id), film);
  assert.equal(E.titleById("tv:999999"), null);
});

function flagOn(E, shows){ E.SHOWS = shows; E.applyShowsFlag(true); }
async function withShows(shows){
  const E = loadEngine();
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  return E;
}

test("CAS-2347 AC2: 'Real Housewives' returns only SHOW results, each tagged SHOW; a film title returns MOVIE-tagged results", async () => {
  const E = await withShows(rhShows());
  assert.equal(E.findShowsOn(), true);
  E.setFindSearchDirect("Real Housewives");
  const rows = E.findSortedRows();
  assert.equal(rows.length, 2);
  rows.forEach(r => { assert.equal(r.media, "show"); assert.match(E.cardHTML(r, false, { typeTag: true }), /class="titleic show"/); });
  assert.equal(E.findCountText(rows), "2 results · 0 movies · 2 shows");
  const film = E.MOVIES.find(m => m.title && /^[A-Za-z]{6,}/.test(m.title));
  E.setFindSearchDirect(film.title);
  const frows = E.findSortedRows();
  assert.ok(frows.some(r => r.tmdb_id === film.tmdb_id && r.media !== "show"));
  const mrow = frows.find(r => r.tmdb_id === film.tmdb_id && r.media !== "show");
  assert.match(E.cardHTML(mrow, false, { typeTag: true }), /class="titleic movie"/);
  const n = frows.length, s = frows.filter(r => r.media === "show").length;
  assert.equal(E.findCountText(frows), `${n} result${n === 1 ? "" : "s"} · ${n - s} movie${n - s === 1 ? "" : "s"} · ${s} show${s === 1 ? "" : "s"}`);
});

test("CAS-2347: TYPE chips carry the counts; Movies and Shows narrow the result; a show is found by its creator", async () => {
  const E = await withShows(rhShows());
  E.setFindSearchDirect("Ann Creator");
  const html = E.findTypeHTML();
  assert.match(html, /TYPE/);
  assert.match(html, /All 3/); assert.match(html, /Movies 0/); assert.match(html, /Shows 3/);
  E.setFindTypeDirect("shows");
  assert.equal(E.findCountText(E.findSortedRows()), "3 shows");
  E.setFindTypeDirect("movies");
  assert.equal(E.findSortedRows().length, 0);
});

test("CAS-2347 AC4: a show card never renders Budget, Gross or a dot trail; its only action is Progress", async () => {
  const E = await withShows(rhShows());
  const html = E.cardHTML(E.SHOWS[0], false, { typeTag: true });
  assert.doesNotMatch(html, /Budget|Gross|Blockbuster|wdot|r-money|r-awards/);
  assert.match(html, /class="ctl watch showprog"/);
  assert.match(html, /Released<\/span><b>1 Mar 24/);
  assert.match(html, /seasonchip">Season 4 · Mar 2024</);
  E.expandedSet.add(E.SHOWS[0].id); assert.match(E.showCardHTML(E.SHOWS[0]), /class="srow tbd"/, "a renewed-but-undated season is a dashed TBA row"); E.expandedSet.delete(E.SHOWS[0].id);
  assert.deepEqual(Array.from(E.SHOW_PROGRESS_STATES, s => s.key), ["none", "watching", "up_to_date", "finished", "dropped"]);
  assert.deepEqual(Array.from(E.SHOW_PROGRESS_STATES, s => E.showProgressLabel(E.SHOWS[0], s.key)),
    ["Not started", "Watching S4", "Up to date", "Finished", "Stopped watching"]);
});

test("CAS-2347: season chip and badges follow the rules", () => {
  const E = loadEngine();
  const d = n => { const t = new Date(Date.parse(E.window.TODAY || new Date().toISOString().slice(0, 10)) - n * 864e5); return t.toISOString().slice(0, 10); };
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(E.showSeasonChip(show(1, "A", { show_type: "Miniseries" })), "Limited series · Mar 2024");
  assert.equal(E.showSeasonChip(show(1, "A", { number_of_seasons: 1, seasons: [{ n: 1, air_date: "2024-01-01" }] })), "Season 1 · Jan 2024");
  assert.equal(E.showSeasonChip(show(1, "A")), "Season 4 · Mar 2024");
  const one = { number_of_seasons: 1, seasons: [{ n: 1, air_date: today }], latest_season_air_date: today };
  assert.ok(E.showBadgeList(show(1, "A", one)).includes("New series"));
  assert.ok(E.showBadgeList(show(1, "A", { score: 85 })).includes("Returning hit"));
  assert.ok(!E.showBadgeList(show(1, "A", { score: 79 })).includes("Returning hit"));
  assert.ok(E.showBadgeList(show(1, "A", { status_tmdb: "Ended", latest_season_air_date: today })).includes("Final season"));
  assert.ok(E.showBadgeList(show(1, "A", { status_tmdb: "Ended", latest_season_air_date: "2019-01-01" })).includes("Ended"));
  assert.ok(E.showBadgeList(show(1, "A", { status_tmdb: "Canceled" })).includes("Cancelled"));
});

test("CAS-2347: choosing a Progress state is held per show; Not started clears it; a rating is held under the tv: id", async () => {
  const E = await withShows(rhShows());
  E.window.pickShowProgress("tv:101", "watching");
  assert.equal(E.showProgress.get("tv:101").state, "watching");
  assert.equal(E.showProgressLabel(E.SHOWS[0]), "Watching S4");
  E.window.pickShowProgress("tv:101", "finished");
  assert.equal(E.showProgress.get("tv:101").state, "finished");
  E.window.pickShowRating("tv:101", "wow");
  assert.equal(E.showRatings.get("tv:101"), "wow");
  E.window.pickShowRating("tv:101", "wow");
  assert.equal(E.showRatings.has("tv:101"), false, "a repeat tap clears the rating");
  E.window.pickShowProgress("tv:101", "none");
  assert.equal(E.showProgress.has("tv:101"), false);
});
