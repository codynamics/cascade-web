// CAS-2295: the Score adjustments header count equals the sum of the genre rows' weekly counts.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("CAS-2295: adjustments on a genre in none of your lists are left out of the header", () => {
  const act = { n: 3, byGenre: { Action: 2, Western: 1, Mystery: 1 } };
  // fixture: Mystery is in none of the lists (no row); one Action adjustment is on a sub-genre
  const unused = new Set(["Mystery"]);
  const shown = E.adjShownCount(act, unused);
  const rows = ["Action", "Western"].reduce((t, g) => t + (act.byGenre[g] || 0), 0);
  assert.equal(shown, rows);
  assert.equal(shown, 3);
  assert.notEqual(shown, act.n + 1);
});

test("CAS-2295: with no unused genres the header equals the whole count", () => {
  const act = { n: 4, byGenre: { Action: 3, Drama: 1 } };
  assert.equal(E.adjShownCount(act, new Set()), 4);
  assert.equal(E.adjShownCount({ n: 0, byGenre: {} }, null), 0);
});
