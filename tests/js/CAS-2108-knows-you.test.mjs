// CAS-2108: "How well Cascade knows you" — the pure score, Never / Cinema releases exclusion, level boundaries.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const film = (...genres) => ({ genres });
// Action: 6x Action|Adventure, 3x Action|Thriller, 1x Action|Comedy -> 80% cover = first two pairs (9 of 10).
const films = [
  ...Array(6).fill(0).map(() => film("Action", "Adventure")),
  ...Array(3).fill(0).map(() => film("Action", "Thriller")),
  film("Action", "Comedy"),
  ...Array(4).fill(0).map(() => film("Western", "Drama")),
  film("Horror", "Thriller"),
];

test("CAS-2108: common pairs are the smallest frequency prefix covering 80%", () => {
  const c = E.knowsYouCommonPairs(films);
  assert.deepEqual([...c.Action.map(e => e.key)], ["Action|Adventure", "Action|Thriller"]);
  assert.deepEqual([...c.Western.map(e => e.key)], ["Western|Drama"]);
});

test("CAS-2108: pair scores 1 at >=3 ratings, 0.4 at 1-2, 0 at none; genre % rounds; overall is the plain average", () => {
  const k = E.knowsYouCompute(films, new Set(["Action", "Western"]), new Set(),
    { "Action|Adventure": 3, "Action|Thriller": 1 }, new Set());
  const by = Object.fromEntries(k.genres.map(x => [x.genre, x.pct]));
  assert.equal(by.Action, 70);     // (1 + 0.4) / 2
  assert.equal(by.Western, 0);
  assert.equal(k.overall, 35);     // (70 + 0) / 2
  assert.deepEqual([...k.genres.map(x => x.genre)], ["Action", "Western"]);   // sorted by % desc
});

test("CAS-2108: a Never genre, or one in no own list (Cinema releases), is not counted", () => {
  const pairN = { "Action|Adventure": 3, "Action|Thriller": 3 };
  const base = E.knowsYouCompute(films, new Set(["Action", "Western"]), new Set(), pairN, new Set());
  const never = E.knowsYouCompute(films, new Set(["Action", "Western"]), new Set(["Western"]), pairN, new Set());
  assert.deepEqual([...never.genres.map(x => x.genre)], ["Action"]);
  assert.equal(never.overall, 100);
  assert.equal(base.overall, 50);
  // Cinema releases is never an own list, so its genres never reach ownGenres: Horror stays out.
  assert.ok(!base.genres.some(x => x.genre === "Horror"));
});

test("CAS-2108: 'Most useful next' prefers a Favourite genre with an uncovered common pair", () => {
  const pairN = { "Action|Adventure": 3 };
  const k = E.knowsYouCompute(films, new Set(["Action", "Western"]), new Set(), pairN, new Set(["Action"]));
  assert.equal(k.next.genre, "Action"); assert.equal(k.next.other, "Thriller");
  const k2 = E.knowsYouCompute(films, new Set(["Action", "Western"]), new Set(), pairN, new Set());
  assert.equal(k2.next.genre, "Western");   // lowest overall
});

test("CAS-2108: level boundaries 24/25/49/50/74/75", () => {
  const L = E.knowsYouLevel;
  assert.equal(L(24), "Just getting to know you");
  assert.equal(L(25), "Getting to know you");
  assert.equal(L(49), "Getting to know you");
  assert.equal(L(50), "Knows you fairly well");
  assert.equal(L(74), "Knows you fairly well");
  assert.equal(L(75), "Knows you well");
});

test("CAS-2108: live knowsYou() runs against the engine without throwing and stays within 0..100", () => {
  const k = E.knowsYou();
  assert.ok(k.overall >= 0 && k.overall <= 100);
});
