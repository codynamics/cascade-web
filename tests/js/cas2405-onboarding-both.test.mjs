// CAS-2405: onboarding creates Me (and its partner/family/service/person lists) as Both movies and shows; the repair path keeps its type.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const who = { picks:{ Action:"incl" }, partner:true, kids:true, topSvc:"nfx", person:"Christopher Nolan" };

test("onboarding lists are Both (Cinema releases stays as is)", () => {
  E.setShowsEnabledDirect(true);
  const list = E.oneAgentStarterMoods(who, ["M"]);
  for(const id of ["me","date","family","topsvc","fav-person"]){
    const m = list.find(x => x.id===id);
    assert.equal(m.medium, "both", id);
    assert.equal(E.moodMedium(m), "both", id);
  }
  assert.equal(list.find(x => x.id==="me").showShows, "40");
  assert.equal(list.find(x => x.id==="releases").medium, undefined);
});

test("repair path (no who) leaves lists untyped = Movies", () => {
  E.setShowsEnabledDirect(true);
  const list = E.oneAgentStarterMoods(undefined, ["M"]);
  assert.equal(list.find(x => x.id==="me").medium, undefined);
});
