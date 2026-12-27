// CAS-2358: the closed show card is the movie card's layout (score box, synopsis, three buttons) with no season
// boxes; the season boxes and credits exist only in the expanded card; one status badge, never Returning hit + Ended.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, extra = {}){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2024-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 3, number_of_episodes: 24, genres: ["Drama"], age_rating: "MA15+", creators: ["Ann Creator"],
    cast: ["Bea Actor"], synopsis: "A synopsis.", seasons: [{ n: 1, air_date: "2022-03-01" }, { n: 2, air_date: "2023-03-01" },
      { n: 3, air_date: "2024-03-01" }], offers: [{ service: "Netflix", type: "sub", price: null }], score: 84, trailers: [],
    status: ["included_streaming"], ...extra };
}

test("CAS-2358 AC1: closed show card has score box, synopsis, three buttons and no season boxes; expanded has them", () => {
  const E = loadEngine();
  const m = show(7, "Closed Show");
  E.SHOWS = [m];
  E.expandedSet.delete(m.id);
  const closed = E.showCardHTML(m);
  assert.match(closed, /class="qone"/);
  assert.match(closed, /class="synopsis"/);
  assert.equal((closed.match(/<button type="button" class="ctl /g) || []).length, 3);
  assert.doesNotMatch(closed, /class="sbox|seasonsrow|class="seasons"|Creators|Episodes/);
  E.expandedSet.add(m.id);
  const open = E.showCardHTML(m);
  assert.match(open, /class="sbox"/);
  assert.match(open, /seasonsrow/);
  E.expandedSet.delete(m.id);
});

test("CAS-2358 AC2: Ended never gets Returning hit; Returning Series gets it only by the rule and never Ended", () => {
  const E = loadEngine();
  const ended = E.showBadgeList(show(1, "A", { status_tmdb: "Ended", latest_season_air_date: "2019-01-01", score: 90 }));
  assert.ok(!ended.includes("Returning hit")); assert.ok(ended.includes("Ended"));
  const cancelled = E.showBadgeList(show(1, "A", { status_tmdb: "Canceled", score: 90 }));
  assert.ok(!cancelled.includes("Returning hit")); assert.deepEqual(Array.from(cancelled), ["Cancelled"]);
  const ret = E.showBadgeList(show(1, "A", { score: 90 }));
  assert.ok(ret.includes("Returning hit")); assert.ok(!ret.includes("Ended"));
  assert.ok(!E.showBadgeList(show(1, "A", { score: 70 })).includes("Returning hit"));
});
