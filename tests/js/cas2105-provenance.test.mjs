// CAS-2105's provenance line is gone: the score box carries the adjustment, so a moved score adds no line to the card.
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

for(const [adj, pub] of [[5,70],[-9,74],[0,70]]){
  test(`no provenance line for an adjustment of ${adj}`, () => {
    withCascades([oneAgent({ combo:{ "Action|Horror": adj } })], () => {
      assert.equal(E.oneProvenanceHTML(scoredFilm(["Action","Horror"], pub)), "");
    });
  });
}
