// CAS-2105: the card's provenance line and the one-line list role under the list chips.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

function ratingForScore(target){
  let lo = 0, hi = 100;
  for(let i = 0; i < 60; i++){
    const mid = (lo + hi) / 2;
    if(Math.round(E.wmScaled(mid)) < target) lo = mid; else hi = mid;
  }
  let v = hi;
  for(let i = 0; i < 2000 && Math.round(E.wmScaled((v/10)*10)) !== target; i++) v += 0.01;
  return v / 10;
}
let _id = 90610001;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2105 fixture ${id}`, genres, status:["included_streaming"],
    wm_critic_score:null, wm_user_rating: ratingForScore(score), _fixture:true };
  if(E.cascadeScore(m) !== score) throw new Error("fixture score setup failed");
  return m;
}
function withCascades(agents, fn){
  const saved = [...E.cascades];
  E.cascades.length = 0;
  agents.forEach(a => E.cascades.push(a));
  try{ return fn(); }
  finally{ E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); }
}
const oneAgent = o => ({ id:"cas2105", name:"Me", v:2, styles:{}, combo:{}, seenAdj:{}, dismissed:[], ...o });

test("CAS-2105 AC1: adjusted up shows green ▲N with the public score", () => {
  withCascades([oneAgent({ combo:{ "Action|Horror": 5 } })], () => {
    const html = E.oneProvenanceHTML(scoredFilm(["Action","Horror"], 70));
    assert.match(html, /r-prov up/);
    assert.ok(html.includes("▲5 from your taste · public score 70"));
  });
});
test("CAS-2105 AC1: adjusted down shows amber ▼N", () => {
  withCascades([oneAgent({ combo:{ "Action|Horror": -9 } })], () => {
    const html = E.oneProvenanceHTML(scoredFilm(["Action","Horror"], 74));
    assert.match(html, /r-prov down/);
    assert.ok(html.includes("▼9 from your taste · public score 74"));
  });
});
test("CAS-2105 AC1: no adjustment shows no line", () => {
  withCascades([oneAgent({})], () => {
    assert.equal(E.oneProvenanceHTML(scoredFilm(["Action","Horror"], 70)), "");
  });
});
test("CAS-2105 AC2: list role differs for Me, Cinema releases and Train Cascade", () => {
  const me = E.oamListRoleHTML("m1"), rel = E.oamListRoleHTML("releases"), tr = E.oamListRoleHTML("train");
  assert.ok(me.includes("Your best unwatched films."));
  assert.ok(rel.includes("Everything new in cinemas."));
  assert.ok(tr.includes("Films Cascade would most like your rating on."));
  assert.equal(new Set([me, rel, tr]).size, 3);
});
