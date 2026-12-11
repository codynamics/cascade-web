// CAS-1389: the watch-next star (CAS-1295) lives on the normal card only — a tap-opened stub (stubHTML)
// no longer carries its own star button. cardHTML keeps its star, so the two must diverge on the same film.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("CAS-1389: stubHTML has no star, cardHTML still does, for the same film", () => {
  const m = E.MOVIES[0];
  assert.ok(m, "sanity: the catalogue must carry at least one film");
  assert.ok(!E.stubHTML(m).includes("data-star="), "stubHTML must not render the watch-next star");
  // CAS-2086: the star only means something inside a list, so only a Watch card (inWatch) carries it.
  assert.ok(E.cardHTML(m, false, {inWatch:true}).includes("data-star="), "a Watch cardHTML must still render the star");
  assert.ok(!E.cardHTML(m, false).includes("data-star="), "a card outside Watch (Database, Alerts) must not");
});
