// CAS-2102: the Gem rule — unrated, least-seen quarter of the list, own score >= list median, taste adjustment not negative.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

// 8 films; popularity percentile 10..80 (lower = fewer have seen it); the least-seen quarter is ids 1 and 2.
const films = Array.from({ length: 8 }, (_, i) => ({ tmdb_id: i + 1, wm_popularity_percentile: (i + 1) * 10 }));
const SCORE = { 1: 90, 2: 90, 3: 60, 4: 60, 5: 70, 6: 70, 7: 80, 8: 80 };   // median 75
const none = () => 0;
const notRated = () => false;

test("CAS-2102: a least-seen, high-scoring, unrated film with no negative adjustment is a Gem", () => {
  const g = E.gemIdsIn(films, m => SCORE[m.tmdb_id], none, notRated);
  assert.deepEqual([...g].sort(), [1, 2]);
});

test("CAS-2102: a film with a negative taste adjustment is never a Gem", () => {
  const g = E.gemIdsIn(films, m => SCORE[m.tmdb_id], m => (m.tmdb_id === 1 ? -3 : 2), notRated);
  assert.deepEqual([...g], [2]);
});

test("CAS-2102: a rated film, a below-median film and a well-seen film are not Gems", () => {
  const rated = E.gemIdsIn(films, m => SCORE[m.tmdb_id], none, m => m.tmdb_id === 1);
  assert.deepEqual([...rated], [2]);
  const low = E.gemIdsIn(films, m => (m.tmdb_id === 2 ? 50 : SCORE[m.tmdb_id]), none, notRated);
  assert.deepEqual([...low], [1]);
  const wellSeen = E.gemIdsIn(films, m => (m.tmdb_id === 8 ? 99 : SCORE[m.tmdb_id]), none, notRated);
  assert.ok(!wellSeen.has(8));
});

test("CAS-2102: no Gems on Cinema releases or Train Cascade", () => {
  E.gemRefresh(films, { id: "releases" });
  assert.equal(E.gemTagHTML(films[0]), "");
  E.gemRefresh(films, { id: "train" });
  assert.equal(E.gemTagHTML(films[0]), "");
});

test("CAS-2152: no Gems while the member has rated nothing; one rating restores the CAS-2102 rules", () => {
  const none0 = E.gemIdsIn(films, m => SCORE[m.tmdb_id], none, notRated, false);
  assert.deepEqual([...none0], []);
  const one = E.gemIdsIn(films, m => SCORE[m.tmdb_id], none, m => m.tmdb_id === 5, true);
  assert.deepEqual([...one].sort(), [1, 2]);
});
