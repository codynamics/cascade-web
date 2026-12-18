// CAS-2290: a sub-genre only adjusts once it has 2 ratings; a member-set value applies at once.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

function ratingForScore(target){
  let lo = 0, hi = 100;
  for(let i = 0; i < 60; i++){ const mid = (lo + hi) / 2; if(Math.round(E.wmScaled(mid)) < target) lo = mid; else hi = mid; }
  let v = hi;
  for(let i = 0; i < 2000 && Math.round(E.wmScaled((v/10)*10)) !== target; i++) v += 0.01;
  return v / 10;
}
let _id = 92290001;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2290 fixture ${id}`, genres, status:["included_streaming"],
    wm_critic_score:null, wm_user_rating: ratingForScore(score), _fixture:true, availability_confidence:"confirmed",
    offers:[{service:"Amazon Prime Video", type:"sub", price:null, format:null}] };
  if(E.cascadeScore(m) !== score) throw new Error("fixture setup: score mismatch");
  return m;
}
const SETS = ["watched","disliked","indifferent","wowed","enjoyed","blocked"];
function withWows(n, fn){
  const saved = {}; SETS.forEach(k => { saved[k] = new Set(E[k]); E[k].clear(); });
  const films = Array.from({length:n}, () => scoredFilm(["Western","Drama"], 50));
  films.forEach(m => { E.MOVIES.push(m); E.watched.add(m.tmdb_id); E.wowed.add(m.tmdb_id); });
  E.invalidateComputeCaches();
  try{ return fn(); }
  finally{
    films.forEach(m => { const i = E.MOVIES.indexOf(m); if(i !== -1) E.MOVIES.splice(i, 1); });
    SETS.forEach(k => { E[k].clear(); saved[k].forEach(id => E[k].add(id)); });
    E.invalidateComputeCaches();
  }
}
function withAgent(c, fn){
  const saved = [...E.cascades]; E.cascades.length = 0; E.cascades.push(c);
  try{ return fn(); } finally { E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); }
}
const agent = combo => ({ id:"cas2290", name:"A", v:2, combo, seenAdj:{}, dismissed:[], styles:{} });
const key = "Western|Drama";

test("CAS-2290 (a): a pair with 1 Wow gives 0 in oneScore and in the Taste value", () => {
  withWows(1, () => withAgent(agent({}), () => {
    const m = scoredFilm(["Western","Drama"], 80);
    assert.equal(E.oneComboValue(key), 0);
    assert.equal(E.oneScore(m), 80);
    const row = E.oaComboStats(E.cascades[0], "Western").find(r => r.key === key);
    assert.equal(row.points, 0);
  }));
});

test("CAS-2290 (b): with a second rating the pair gives the learned value", () => {
  withWows(2, () => withAgent(agent({}), () => {
    const learned = E.oneComboAdj(key);
    assert.notEqual(learned, 0);
    assert.equal(E.oneComboValue(key), learned);
    assert.equal(E.oneScore(scoredFilm(["Western","Drama"], 80)), Math.max(1, Math.min(99, 80 + learned)));
  }));
});

test("CAS-2290 (c): a member-set +5 on a 1-rating pair applies +5", () => {
  withWows(1, () => withAgent(agent({[key]: 5}), () => {
    assert.equal(E.oneScore(scoredFilm(["Western","Drama"], 80)), 85);
    const row = E.oaComboStats(E.cascades[0], "Western").find(r => r.key === key);
    assert.equal(row.points, 5);
  }));
});
