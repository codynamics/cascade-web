// CAS-2110 (rules updated by CAS-2194): Train Cascade selection — scattergun vs targeted by genre %, Never/rated excluded, 40 max, <=6 per genre.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
let nextId = 1;
const mk = (genres, gross = 100e6, extra = {}) => ({ tmdb_id: nextId++, genres, worldwide_gross: gross, year: "2015", status: ["included_streaming"], ...extra });
const ctx = (o = {}) => ({ never: new Set(), maxYear: 2025, rated: () => false, inCinema: () => false, ...o });
const g = (genre, pct, uncovered = []) => ({ genre, pct, uncovered });

test("CAS-2110: genre under 30% is scattergun — one film per distinct first sub-genre pair, gross desc", () => {
  const films = [mk(["Action", "Adventure"], 900e6), mk(["Action", "Adventure"], 800e6), mk(["Action", "Thriller"], 700e6), mk(["Action"], 600e6)];
  const out = E.trainSelect(films, { genres: [g("Action", 10)] }, ctx());
  assert.deepEqual([...out.map(e => e.film.worldwide_gross)], [900e6, 700e6, 600e6]);
  assert.ok(out.every(e => e.tag === "◎ Teaches Cascade: Action"));
});

test("CAS-2110: genre 30-39% is targeted — only films with an uncovered common pair, tag names the pair", () => {
  const films = [mk(["Action", "Adventure"], 900e6), mk(["Action", "Thriller"], 700e6), mk(["Action", "Thriller"], 650e6)];
  const out = E.trainSelect(films, { genres: [g("Action", 35, [{ key: "Action|Thriller", other: "Thriller" }])] }, ctx());
  assert.deepEqual([...out.map(e => e.film.worldwide_gross)], [700e6, 650e6]);
  assert.equal(out[0].tag, "◎ Teaches Cascade: Action + Thriller");
});

test("CAS-2110: short names Sci-fi and Doco, genres at 40%+ get no slots", () => {
  const films = [mk(["Science Fiction", "Action"]), mk(["Documentary", "History"]), mk(["Drama", "Romance"])];
  const out = E.trainSelect(films, { genres: [g("Science Fiction", 0), g("Documentary", 5), g("Drama", 40)] }, ctx());
  assert.deepEqual([...out.map(e => e.tag).sort()], ["◎ Teaches Cascade: Doco", "◎ Teaches Cascade: Sci-fi"]);
});

test("CAS-2110: rated, Never, recent, in-cinema and non-streaming films are excluded", () => {
  const ok = mk(["Action", "Adventure"]);
  const rated = mk(["Action", "Thriller"]), never = mk(["Action", "Horror"]), recent = mk(["Action", "Comedy"], 100e6, { year: "2026" });
  const cinema = mk(["Action", "Crime"]), notStreaming = mk(["Action", "War"], 100e6, { status: ["rental"] });
  const out = E.trainSelect([ok, rated, never, recent, cinema, notStreaming], { genres: [g("Action", 0)] },
    ctx({ never: new Set(["Horror"]), rated: id => id === rated.tmdb_id, inCinema: m => m === cinema }));
  assert.deepEqual([...out.map(e => e.film.tmdb_id)], [ok.tmdb_id]);
});

test("CAS-2110: at most 6 per genre and 40 in all; at least 1 per genre", () => {
  const names = ["Action", "Comedy", "Drama", "Horror", "Thriller", "Western", "War", "Crime", "Romance", "Animation"];
  const films = [];
  names.forEach(n => ["A", "B", "C", "D", "E", "F", "G", "H"].forEach(s => films.push(mk([n, "Sub" + s]))));
  const out = E.trainSelect(films, { genres: names.map(n => g(n, 0)) }, ctx());
  assert.equal(out.length, 40);
  names.forEach(n => { const c = out.filter(e => e.genre === n).length; assert.ok(c >= 1 && c <= 6, n + " " + c); });
  const slots = E.trainSlots(names.map((n, i) => g(n, i * 3)));
  assert.ok(slots.reduce((a, b) => a + b, 0) <= 40 && slots.every(s => s >= 1 && s <= 6));
});

test("CAS-2110: fewer than 40 when the eligible films run out; none when nothing is under 40%", () => {
  const out = E.trainSelect([mk(["Action", "Adventure"])], { genres: [g("Action", 0)] }, ctx());
  assert.equal(out.length, 1);
  assert.equal(E.trainSelect([mk(["Action"])], { genres: [g("Action", 60)] }, ctx()).length, 0);
});

test("CAS-2110: live trainState() runs against the engine", () => {
  const s = E.trainState();
  assert.equal(typeof s.available, "boolean");
});
