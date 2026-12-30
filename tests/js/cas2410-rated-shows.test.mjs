// CAS-2410: "Also show what I rated" covers shows: a show rated at a chosen level is listed even when it fails the
// list's other rules, and it never spends a Best N place.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, score, over){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2015-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 2, genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [],
    offers: [{ service: "Netflix", type: "sub", price: null }], score, trailers: [], status: ["included_streaming"], ...over };
}
async function setup(){
  const E = loadEngine();
  const shows = [show(1, "Best", 90), show(2, "Second", 80), show(3, "RatedLow", 10, { age_rating: "R 18+" })];
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  E.cascades.length = 0; E.cascades.push({ id: "cas2410", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [] });
  E.showRatings.clear(); E.showRatings.set("tv:3", "liked");
  return E;
}
const list = (extra) => ({ id: "cas2410-list", name: "L", medium: "both", ages: ["MA 15+"], show: "all", showShows: "20", ...extra });

test("CAS-2410 AC3: a Watch Again show that fails the age rule is still listed", async () => {
  const E = await setup();
  const s3 = E.SHOWS.find(s => s.id === "tv:3");
  assert.equal(E.showInOneAgentMood(s3, list({ rated: [] })), false, "no rated levels: the age rule drops it");
  assert.equal(E.showInOneAgentMood(s3, list({ rated: ["liked"] })), true, "Watch Again chosen: listed");
  assert.equal(E.showInOneAgentMood(s3, list({ rated: ["wow"] })), false, "another level chosen: not listed");
});

test("CAS-2410 AC3: a rated show does not use up a Best N place", async () => {
  const E = await setup();
  const rows = E.showsListRows(list({ rated: ["liked"], showShows: "20" }));
  assert.deepEqual(rows.map(s => s.id).sort(), ["tv:1", "tv:2", "tv:3"]);
  // Best 20 can't bite with three shows; force a cap of 1 by overriding OAM_SHOW_N for this list's key
  E.OAM_SHOW_N["20"] = 1;
  try {
    const capped = E.showsListRows(list({ rated: ["liked"], showShows: "20" })).map(s => s.id);
    assert.ok(capped.includes("tv:3"), "rated show kept");
    assert.ok(capped.includes("tv:1"), "the one Best N place still goes to the best unrated show");
    assert.equal(capped.length, 2);
  } finally { E.OAM_SHOW_N["20"] = 20; }
});
