// CAS-2194: Train batch selection on fixed fixtures — streaming only, no box-office floor, pending-suggestion genres
// excluded, passed-over films held back for 90 days, ordering by popularity percentile then gross.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
let nextId = 5000;
const mk = (genres, extra = {}) => ({ tmdb_id: nextId++, genres, worldwide_gross: 100e6, wm_popularity_percentile: 50, year: "2015", status: ["included_streaming"], ...extra });
const ctx = (o = {}) => ({ never: new Set(), maxYear: 2025, rated: () => false, inCinema: () => false, pending: new Set(), passed: {}, today: "2026-12-16", ...o });
const g = (genre, pct) => ({ genre, pct, uncovered: [] });
const ids = out => [...out.map(e => e.film.tmdb_id)];

test("CAS-2194 (a): only included_streaming films are picked, up to 40", () => {
  const films = [];
  for (let i = 0; i < 60; i++) films.push(mk(["Action", "Sub" + i]));
  const notStreaming = [mk(["Action", "X1"], { status: ["rental"] }), mk(["Action", "X2"], { status: ["pvod"] }), mk(["Action", "X3"], { status: ["in_cinema"] })];
  const names = ["Action", "Comedy", "Drama", "Horror", "Thriller", "Western", "War", "Crime"];
  names.slice(1).forEach(n => { for (let i = 0; i < 8; i++) films.push(mk([n, "S" + i])); });
  const out = E.trainSelect([...films, ...notStreaming], { genres: names.map(n => g(n, 0)) }, ctx());
  assert.equal(out.length, 40);
  assert.ok(out.every(e => e.film.status.includes("included_streaming")));
  assert.ok(!ids(out).some(id => notStreaming.some(f => f.tmdb_id === id)));
});

test("CAS-2194 (b): a film with worldwide_gross 0 can be picked", () => {
  const f = mk(["Action", "Adventure"], { worldwide_gross: 0 });
  assert.deepEqual(ids(E.trainSelect([f], { genres: [g("Action", 0)] }, ctx())), [f.tmdb_id]);
});

test("CAS-2194 (c): a genre with a pending suggestion contributes no films", () => {
  const a = mk(["Action", "Adventure"]), c = mk(["Comedy", "Romance"]);
  const out = E.trainSelect([a, c], { genres: [g("Action", 0), g("Comedy", 0)] }, ctx({ pending: new Set(["Action"]) }));
  assert.deepEqual(ids(out), [c.tmdb_id]);
  assert.equal(E.trainSelect([a, c], { genres: [g("Action", 0), g("Comedy", 0)] }, ctx({ pending: new Set(["Action", "Comedy"]) })).length, 0);
});

test("CAS-2194 (d): passed 30 days ago is held back while others exist; passed 100 days ago can be picked", () => {
  const fresh = mk(["Action", "A1"]), p30 = mk(["Action", "A2"], { wm_popularity_percentile: 99 }), p100 = mk(["Action", "A3"], { wm_popularity_percentile: 98 });
  const passed = { [p30.tmdb_id]: "2026-11-16", [p100.tmdb_id]: "2026-09-07" };
  const out = E.trainSelect([fresh, p30, p100], { genres: [g("Action", 0)] }, ctx({ passed }));
  assert.ok(ids(out).includes(fresh.tmdb_id) && ids(out).includes(p100.tmdb_id));
  assert.ok(ids(out).includes(p30.tmdb_id), "a recently passed film still fills a genre slot that nothing else can");
});

test("CAS-2194 (d): with the genre's slots already full, a recently passed film is not picked", () => {
  const films = [];
  for (let i = 0; i < 6; i++) films.push(mk(["Action", "F" + i], { wm_popularity_percentile: 10 }));
  const p30 = mk(["Action", "P"], { wm_popularity_percentile: 99 });
  const out = E.trainSelect([...films, p30], { genres: [g("Action", 0)] }, ctx({ passed: { [p30.tmdb_id]: "2026-11-16" } }));
  assert.equal(out.length, 6);
  assert.ok(!ids(out).includes(p30.tmdb_id));
  const old = E.trainSelect([...films, p30], { genres: [g("Action", 0)] }, ctx({ passed: { [p30.tmdb_id]: "2026-09-07" } }));
  assert.ok(ids(old).includes(p30.tmdb_id));
});

test("CAS-2194 (e): ordering is popularity percentile desc, then gross desc, then id", () => {
  const a = mk(["Action", "A"], { wm_popularity_percentile: 40, worldwide_gross: 900e6 });
  const b = mk(["Action", "B"], { wm_popularity_percentile: 90, worldwide_gross: 1e6 });
  const c = mk(["Action", "C"], { wm_popularity_percentile: 90, worldwide_gross: 5e6 });
  assert.deepEqual(ids(E.trainSelect([a, b, c], { genres: [g("Action", 0)] }, ctx())), [c.tmdb_id, b.tmdb_id, a.tmdb_id]);
});

test("CAS-2198: a film the list pool hides never enters a Train batch", () => {
  const shown = mk(["Action", "Adventure"]), hidden = mk(["Action", "Thriller"], { wm_popularity_percentile: 99 });
  const out = E.trainSelect([shown, hidden], { genres: [g("Action", 0)] }, ctx({ listable: m => m.tmdb_id !== hidden.tmdb_id }));
  assert.deepEqual(ids(out), [shown.tmdb_id]);
});
