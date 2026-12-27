// CAS-2359: Releases · Shows orders by latest_season_air_date (the Watch listing's Release-date sort included), and honours How far back.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, extra = {}){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2015-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 2, genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [],
    offers: [{ service: "Netflix", type: "sub", price: null }], score: 80, trailers: [], status: ["included_streaming"], ...extra };
}
const fixture = () => [
  show(1, "Adventure Time", { latest_season_air_date: "2017-09-17", score: 70 }),
  show(2, "Arcane", { latest_season_air_date: "2025-11-01", score: 90 }),
  show(3, "Anne", { latest_season_air_date: "2025-11-01", score: 95 }),
  show(4, "Attack", { latest_season_air_date: "2024-06-01", score: 60 }),
  show(5, "Soon B", { latest_season_air_date: "2099-06-01", status: ["upcoming"], offers: [], score: 50 }),
  show(6, "Soon A", { latest_season_air_date: "2099-02-01", status: ["upcoming"], offers: [], score: 40 }),
];
async function withShows(){
  const E = loadEngine();
  const shows = fixture();
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  E.cascades.length = 0; E.cascades.push({ id: "cas2359", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [] });
  return E;
}
const ids = rows => Array.from(rows, r => r.id);

test("CAS-2359 AC1: releases_shows Streaming is newest latest-season first (score breaks a tie), Upcoming soonest first", async () => {
  const E = await withShows();
  const mood = E.releasesShowsMood();
  assert.deepEqual(ids(E.showsListRows(mood, "included_streaming")), ["tv:3", "tv:2", "tv:4", "tv:1"]);
  assert.deepEqual(ids(E.showsListRows(mood, "upcoming")), ["tv:6", "tv:5"]);
});

test("CAS-2359 AC1: the Watch listing's Release-date sort (key cinema) orders shows by latest season, not A-Z", async () => {
  const E = await withShows();
  const rows = E.SHOWS.filter(s => s.status[0] === "included_streaming");
  const out = rows.slice().sort(E.sortForKey("stream", "cinema", false, true));
  assert.deepEqual(ids(out), ["tv:3", "tv:2", "tv:4", "tv:1"]);
  const up = E.SHOWS.filter(s => s.status[0] === "upcoming").sort(E.sortForKey("upcoming", "cinema", false, true));
  assert.deepEqual(ids(up), ["tv:6", "tv:5"]);
});

test("CAS-2359 AC2: a show older than the How far back window is out of releases_shows but still in a Database search", async () => {
  const E = await withShows();
  const mood = { ...E.releasesShowsMood(), years: 2 };
  const cut = E.yearsCutoff(2);
  assert.ok("2017-09-17" < cut);
  const got = ids(E.showsListRows(mood));
  assert.equal(got.includes("tv:1"), false, "Adventure Time is older than the window");
  assert.equal(got.includes("tv:3"), true);
  E.setFindSearchDirect("adventure");
  E.setFindTypeDirect("shows");
  assert.deepEqual(ids(E.findSortedRows()), ["tv:1"]);
});
