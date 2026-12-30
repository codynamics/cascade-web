// CAS-2340: list type (Movies | Shows), Shows-list matching and filters, the Releases · Shows feed.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, extra = {}){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 2, genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [],
    offers: [{ service: "Netflix", type: "sub", price: null }], score: 80, trailers: [], status: ["included_streaming"], ...extra };
}
const fixture = () => [
  show(1, "Alpha", { latest_season_air_date: "2024-01-01", score: 70 }),
  show(2, "Bravo", { latest_season_air_date: "2024-06-01", score: 90, genres: ["Comedy"], status_tmdb: "Ended", show_type: "Miniseries", number_of_seasons: 1 }),
  show(3, "Charlie", { latest_season_air_date: "2025-02-01", score: 60, genres: ["Kids"], number_of_seasons: 5 }),
  show(4, "Delta", { latest_season_air_date: "2099-01-01", status: ["upcoming"], offers: [], score: 50, status_tmdb: "In Production" }),
  show(5, "Echo", { latest_season_air_date: "2025-05-01", status: ["rental"], offers: [{ service: "Apple TV", type: "rent", price: 5 }], score: 85, status_tmdb: "Canceled" }),
  show(6, "Foxtrot", { status: [], offers: [] }),
];
async function withShows(on = true){
  const E = loadEngine();
  const shows = fixture();
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(on);
  E.cascades.length = 0; E.cascades.push({ id: "cas2340", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [] });
  return E;
}
const list = (extra = {}) => ({ id: "L", name: "L", v2: true, find: "genre", styles: [], favs: [], ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], rated: [], svc: null, people: "", ...extra });
const ids = rows => Array.from(rows, r => r.id);

test("CAS-2340 AC1: a Shows list never returns a MOVIES record and a Movies list never returns a SHOWS record", async () => {
  const E = await withShows();
  const mood = list({ medium: "shows" });
  const c = E.oneAgentCriteria ? E.oneAgentCriteria() : null;
  E.MOVIES.slice(0, 300).forEach(m => assert.equal(E.filmInOneAgentMood(m, mood, c), false, "movie in a shows list"));
  const movies = list();
  E.SHOWS.forEach(s => assert.equal(E.filmInOneAgentMood(s, movies, c), false, "show in a movies list"));
  const rows = E.showsListRows(mood);
  assert.ok(rows.length > 0);
  rows.forEach(r => assert.equal(r.media, "show"));
});

test("CAS-2340 AC2: a Shows list's status counts have no in_cinema key, and its stops have no In Cinema", async () => {
  const E = await withShows();
  const counts = E.showsListStatusCounts(list({ medium: "shows" }));
  assert.deepEqual(Object.keys(counts).sort(), ["included_streaming", "rental", "upcoming"]);
  assert.equal("in_cinema" in counts, false);
  assert.deepEqual({ ...counts }, { included_streaming: 3, rental: 1, upcoming: 1 });
  E.oamMoodsListReal();
  E.watchMoods.push(list({ id: "S", medium: "shows" }));
  E.setWatchMoodSelDirect("S");
  const keys = Array.from(E.watchStageStopsNow(), s => s.key);
  assert.equal(keys.includes("in_cinema"), false);
  assert.ok(keys.includes("upcoming") && keys.includes("rent") && keys.includes("stream"));
  E.setWatchMoodSelDirect("releases");
  assert.equal(Array.from(E.watchStageStopsNow(), s => s.key).includes("in_cinema"), true, "a Movies list keeps In Cinema");
});

test("CAS-2340 AC3: releases_shows sorts by latest_season_air_date and refuses a hand-add", async () => {
  const E = await withShows();
  const mood = E.releasesShowsMood();
  assert.equal(mood.id, "releases_shows"); assert.equal(E.moodMedium(mood), "shows");
  const rows = E.showsListRows(mood);
  // upcoming soonest first, then everything else newest air date first
  assert.deepEqual(ids(rows), ["tv:4", "tv:5", "tv:3", "tv:2", "tv:1"]);
  assert.equal(ids(rows).includes("tv:6"), false, "a show with no status is not in a feed");
  E.oamMoodsListReal();
  E.watchMoods.push(list({ id: "S", medium: "shows" }));
  assert.equal(E.oamToggleShowInMood("tv:6", "releases_shows"), false);
  assert.equal(E.releasesShowsMood().in.length, 0);
  assert.equal(E.oamToggleShowInMood("tv:4", "S"), true, "an ordinary Shows list takes hand edits");
});

test("CAS-2340 AC4: the Shows-only filters (Status, Length, Progress) change the result set", async () => {
  const E = await withShows();
  const base = ids(E.showsListRows(list({ medium: "shows" }), "included_streaming"));
  assert.deepEqual(base.sort(), ["tv:1", "tv:2", "tv:3"]);
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", showStatus: "returning" }))).sort(), ["tv:1", "tv:3"]);
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", showStatus: "ended" }))).sort(), ["tv:2", "tv:5"]);
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", showLength: "limited" }))), ["tv:2"]);
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", showLength: "upto3" }))).sort(), ["tv:1", "tv:2", "tv:4", "tv:5"]);
  E.showProgress.set("tv:1", { state: "finished", season: null });
  E.showProgress.set("tv:2", { state: "watching", season: 1 });
  assert.equal(ids(E.showsListRows(list({ medium: "shows", showProgress: "notstarted" }))).includes("tv:2"), false);
  const nf = ids(E.showsListRows(list({ medium: "shows", showProgress: "notfinished" })));
  assert.equal(nf.includes("tv:1"), false); assert.equal(nf.includes("tv:2"), true);
  // genre rules and Kids (shows only)
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", styles: ["Kids"] }))), ["tv:3"]);
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", find: "phrase", people: "echo" }))), ["tv:5"]);
  assert.deepEqual(ids(E.showsListRows(list({ medium: "shows", show: "20", svc: null }), "included_streaming")).length, 3);
});

test("CAS-2340 AC5: flag off — no type control, releases_shows does not exist, medium reads as movies", async () => {
  const E = await withShows(false);
  assert.equal(E.SHOWS_ENABLED, false);
  assert.equal(E.moodMedium(list({ medium: "shows" })), "movies");
  assert.deepEqual(Array.from(E.showsListRows(list({ medium: "shows" }))), []);
  assert.equal(E.oamMoodsListReal().some(m => m.id === "releases_shows"), false, "no releases_shows list with the flag off");
  E.window.setWatchMood("releases_shows");
  assert.notEqual(E.watchMoodSel, "releases_shows", "selecting it is a no-op with the flag off");
  let html = "";
  E.oamMoodsListReal();
  E.oamDraft = E.oamMoodDraftFrom(null);
  const body = { innerHTML: "" };
  E.window.document.getElementById = id => id === "watchSheetBody" ? body : null;
  E.renderOamMoodSheetBody();
  html = body.innerHTML;
  assert.equal(/THIS LIST IS FOR/.test(html), false);
});

test("CAS-2340 (CAS-2403): flag on — a new list shows the type control (defaults to Both) and 'finds shows' once Shows is chosen; an existing list's type can change", async () => {
  const E = await withShows(true);
  const body = { innerHTML: "" };
  E.window.document.getElementById = id => id === "watchSheetBody" ? body : null;
  E.oamMoodsListReal();
  E.oamDraft = E.oamMoodDraftFrom(null);
  assert.equal(E.oamDraft.medium, "both", "CAS-2403: a new list is Both");
  E.renderOamMoodSheetBody();
  assert.match(body.innerHTML, /THIS LIST IS FOR/);
  assert.match(body.innerHTML, /Both: one set of settings\. Movies and shows are each ranked on their own and take turns in the list\./);
  assert.match(body.innerHTML, /HOW THIS LIST FINDS MOVIES AND SHOWS/);
  E.setOamDraftMedium("movies");
  assert.match(body.innerHTML, /HOW THIS LIST FINDS MOVIES/);
  E.setOamDraftMedium("shows");
  assert.match(body.innerHTML, /HOW THIS LIST FINDS SHOWS/);
  assert.equal(E.oamDraft.medium, "shows");
  assert.equal(E.oamDraft.picks.Kids, "incl");
  assert.equal(E.oamMoodFromDraft(E.oamDraft).medium, "shows");
  // CAS-2403: an existing list's type can be changed after it is made
  const saved = list({ id: "X", name: "X", medium: "shows" });
  E.watchMoods.push(saved);
  E.oamDraft = E.oamMoodDraftFrom(saved);
  E.renderOamMoodSheetBody();
  assert.doesNotMatch(body.innerHTML, /data-medium="shows"[^>]*disabled/);
  E.setOamDraftMedium("both");
  assert.equal(E.oamDraft.medium, "both");
});
