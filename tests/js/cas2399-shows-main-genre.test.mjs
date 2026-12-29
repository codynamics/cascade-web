// CAS-2399: a Shows list's genre ticks use only the show's MAIN (first) genre, as a movie list does.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, genres){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2015-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 2, genres, age_rating: "MA 15+", creators: [], cast: [],
    offers: [{ service: "Netflix", type: "sub", price: null }], score: 80, trailers: [], status: ["included_streaming"] };
}
async function withShows(){
  const E = loadEngine();
  const shows = [show(1, "AnimFirst", ["Animation", "Action"]), show(2, "ActionFirst", ["Action", "Animation"])];
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  E.cascades.length = 0; E.cascades.push({ id: "cas2399", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [] });
  return { E, a: E.SHOWS.find(s => s.id === "tv:1"), b: E.SHOWS.find(s => s.id === "tv:2") };
}
const list = (extra) => ({ id: "cas2399-list", name: "L", type: "shows", showsOnly: true, ...extra });

test("CAS-2399 AC1: Action Favourite + Animation Off — only the main genre counts", async () => {
  const { E, a, b } = await withShows();
  const mood = list({ styles: ["Action", "Comedy"], favs: ["Action"] });
  assert.equal(E.showInOneAgentMood(a, mood), false, "Animation main genre is Off");
  assert.equal(E.showInOneAgentMood(b, mood), true, "Action main genre is Favourite");
});

test("CAS-2399 AC1: with every genre on, both are included", async () => {
  const { E, a, b } = await withShows();
  const mood = list({});
  assert.equal(E.showInOneAgentMood(a, mood), true);
  assert.equal(E.showInOneAgentMood(b, mood), true);
});

test("CAS-2399 AC2: Releases · Shows with saved styles excluding Animation", async () => {
  const { E, a, b } = await withShows();
  const mood = { ...E.releasesShowsMood(), styles: ["Action"] };
  assert.equal(E.showInOneAgentMood(a, mood), false);
  assert.equal(E.showInOneAgentMood(b, mood), true);
});
