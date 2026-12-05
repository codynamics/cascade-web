// CAS-2016: oneAgentAlerts is true when ANY of the film's genres has the window's alert on.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const sty = on => ({ bar: 50, al: { cinema: on, rent: false, stream: false } });
function withAgent(styles, fn){
  const saved = [...E.cascades];
  E.cascades.length = 0;
  E.cascades.push({ id:"cas2016", name:"a", v:2, styles, combo:{}, seenAdj:{}, dismissed:[] });
  try{ return fn(); }
  finally{ E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); }
}
const film = { genres:["Drama","Crime","Thriller"] };

test("CAS-2016: only a later genre has cinema on -> alerts", () => {
  withAgent({ Drama:sty(false), Crime:sty(true), Thriller:sty(false) }, () => {
    assert.equal(E.oneAgentAlerts(film, "cinema"), true);
    assert.equal(E.oneAgentAlerts(film, "rent"), false);
  });
});

test("CAS-2016: all genres off -> no alert", () => {
  withAgent({ Drama:sty(false), Crime:sty(false), Thriller:sty(false) }, () => {
    assert.equal(E.oneAgentAlerts(film, "cinema"), false);
  });
});
