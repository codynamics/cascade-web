// CAS-2288: a film's adjustment is its ONE sub-genre's (first two genres) — the number Taste shows. No blending.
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
let _id = 90628801;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2288 fixture ${id}`, genres, status:["included_streaming"],
    wm_critic_score:null, wm_user_rating: ratingForScore(score), _fixture:true };
  if(E.cascadeScore(m) !== score) throw new Error("test setup: fixture score mismatch");
  return m;
}
function withCascades(agents, fn){
  const saved = [...E.cascades];
  E.cascades.length = 0;
  agents.forEach(a => E.cascades.push(a));
  try{ return fn(); }
  finally{ E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); }
}
const agent = combo => ({ id:"cas2288-fixture", name:"My agent", v:2, styles:{}, combo, seenAdj:{}, dismissed:[] });

test("CAS-2288 (a): only the first-two-genre pair counts; an unrated first pair scores public", () => {
  withCascades([agent({ "Western|Drama": 6 })], () => {
    assert.equal(E.oneScore(scoredFilm(["Western","Crime","Thriller","Drama"], 80)), 80);
  });
});
test("CAS-2288 (b): Western, Drama, Crime scores public + 6", () => {
  withCascades([agent({ "Western|Drama": 6 })], () => {
    assert.equal(E.oneScore(scoredFilm(["Western","Drama","Crime"], 80)), 86);
  });
});
test("CAS-2288 (c): a member-set −10 on the first pair is public − 10", () => {
  withCascades([agent({ "Western|Crime": -10, "Western|Drama": 6 })], () => {
    assert.equal(E.oneScore(scoredFilm(["Western","Crime","Thriller","Drama"], 80)), 70);
  });
});
test("CAS-2288 (d): a one-genre film scores its public score", () => {
  withCascades([agent({ "Western|Drama": 6 })], () => {
    assert.equal(E.oneScore(scoredFilm(["Western"], 80)), 80);
  });
});
test("CAS-2288 (e): for 50 catalogue films, oneScore − cascadeScore is the Taste value of the first pair", () => {
  withCascades([agent({})], () => {
    let checked = 0;
    for(const m of E.MOVIES){
      if(checked >= 50) break;
      const pub = E.cascadeScore(m);
      const {keys} = E.mainOtherCombos(m);
      if(pub < 0 || !keys.length) continue;
      const expected = Math.max(1, Math.min(99, Math.round(pub + E.oneComboAdj(keys[0].key))));
      assert.equal(E.oneScore(m), expected, m.title);
      checked++;
    }
    assert.ok(checked > 0);
  });
});
