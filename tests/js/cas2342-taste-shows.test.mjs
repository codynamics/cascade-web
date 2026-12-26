// CAS-2342: one Taste for movies and shows — shared learning, Movies/Shows alert switches.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, genres){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title: "Show " + n, year: "2024", first_air_date: "2022-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2,
    genres, age_rating: "MA 15+", creators: [], cast: [], offers: [], score: 80, trailers: [], status: ["included_streaming"] };
}
async function withShows(shows){
  const E = loadEngine();
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  E.cascades.length = 0; E.cascades.push({ id: "c", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [], appliedSeeded: true });
  return E;
}

test("CAS-2342 AC1: a show rating moves the Sci-fi|Mystery adjustment exactly as a movie rating does", async () => {
  const G = ["Science Fiction", "Mystery"], KEY = "Science Fiction|Mystery";
  const shows = [1,2,3].map(n => show(n, G));
  const E = await withShows(shows);
  const before = E.oneComboAdj(KEY);
  shows.forEach(s => E.showRatings.set(s.id, "notfor"));
  E.invalidateComputeCaches();
  const viaShows = E.oneComboAdj(KEY);
  assert.ok(viaShows < before, `shows moved it: ${before} -> ${viaShows}`);
  // the same three ratings (Will never) on movies with the same genres
  const E2 = await withShows([]);
  [9001,9002,9003].forEach(id => { E2.MOVIES.push({ tmdb_id: id, title: "F" + id, genres: G, score: 80, status: [] }); E2.blocked.add(id); });
  E2.invalidateComputeCaches();
  assert.equal(E2.oneComboAdj(KEY), viaShows);
});

test("CAS-2342 AC1b: flag off, show ratings are ignored", async () => {
  const E = loadEngine();
  E.showRatings.set("tv:1", "disliked");
  E.invalidateComputeCaches();
  assert.equal(E.tasteRatedTitles().some(x => String(x.id).startsWith("tv:")), false);
});

test("CAS-2342 AC2: existing alerts stay the Movies switch; every Shows switch is Off by default", async () => {
  const E = await withShows([show(1, ["Kids"])]);
  const c = E.oneAgentCriteria();
  c.styles = { Action: { bar: 50, al: { cinema: true, rent: false, stream: true } } };
  assert.equal(E.oaAlertsOn(c, "Action"), true);
  assert.deepEqual({ ...c.styles.Action.al }, { cinema: true, rent: false, stream: true });
  E.oaGenres(c).forEach(g => assert.equal(E.oaShowAlertOn(c, g), false, g));
  E.oaToggleShowAlert("Drama");
  assert.equal(E.oaShowAlertOn(c, "Drama"), true);
  assert.equal(E.oaShowAlertOn(c, "Action"), false);
});

test("CAS-2342: Kids appears only once rated or used; row shows SHOWS ONLY, dash, and the count line", async () => {
  const E = await withShows([show(1, ["Kids"]), show(2, ["Kids"])]);
  const c = E.oneAgentCriteria();
  assert.equal(E.oaGenres(c).includes("Kids"), false);
  E.showRatings.set("tv:1", "liked"); E.showRatings.set("tv:2", "enjoyed");
  assert.equal(E.oaGenres(c).includes("Kids"), true);
  const html = E.oaRowHTML(c, "Kids", 0, 0);
  assert.match(html, /SHOWS ONLY/);
  assert.match(html, /2 shows/);
  assert.doesNotMatch(html, /movie/);
  assert.match(E.oaOpenBodyHTML(c, "Kids"), /MOVIES[\s\S]*\u2014[\s\S]*SHOWS/);
  assert.match(E.oaRowHTML(c, "Action", 24, 0), /24 movies/);
});
