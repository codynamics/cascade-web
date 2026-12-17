// CAS-1479: Taste engine — scoring uses APPLIED values; Pixel's learned values become per-genre recommendations.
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
let _id = 91479001;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-1479 fixture ${id}`, genres, status:["included_streaming"],
    wm_critic_score:null, wm_user_rating: ratingForScore(score), _fixture:true, availability_confidence:"confirmed",
    offers:[{service:"Amazon Prime Video", type:"sub", price:null, format:null}] };
  if(E.cascadeScore(m) !== score) throw new Error("fixture setup: score mismatch");
  return m;
}
const SETS = ["watched","disliked","indifferent","wowed","enjoyed","blocked"];
function withVerdicts(assignments, fn){
  const saved = {}; SETS.forEach(k => { saved[k] = new Set(E[k]); E[k].clear(); });
  const films = assignments.map(([m]) => m);
  films.forEach(m => E.MOVIES.push(m));
  assignments.forEach(([m, kind]) => {
    E.watched.add(m.tmdb_id);
    if(kind === "disliked") E.disliked.add(m.tmdb_id);
    if(kind === "wow") E.wowed.add(m.tmdb_id);
  });
  E.invalidateComputeCaches();
  try{ return fn(films); }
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
const agent = () => ({ id:"cas1479", name:"A", v:2, combo:{}, seenAdj:{}, dismissed:[],
  styles:{ "Science Fiction": {bar:60, al:{cinema:false,rent:false,stream:false}} } });
const dislikes = n => Array.from({length:n}, () => [scoredFilm(["Science Fiction","Thriller"], 50), "disliked"]);

test("CAS-1479 AC1: the day-one seed leaves every film's score unchanged", () => {
  withVerdicts(dislikes(2), () => {
    const probes = [60, 70, 80, 90].map(s => scoredFilm(["Science Fiction","Thriller","Drama"], s))
      .concat([scoredFilm(["Science Fiction","Thriller"], 87)]);
    probes.forEach(m => E.MOVIES.push(m));
    const c = agent();
    withAgent(c, () => {
      const before = probes.map(m => E.oneScore(m, c));
      assert.equal(E.tasteSeedApplied(c), true);
      assert.equal(c.appliedSeeded, true);
      assert.equal(c.applied["Science Fiction|Thriller"], E.oneComboAdj("Science Fiction|Thriller"));
      assert.deepEqual(probes.map(m => E.oneScore(m, c)), before);
      assert.equal(E.tasteSeedApplied(c), false, "seeding is once only");
      assert.equal(E.tasteRecs().length, 0, "nothing pending right after the seed");
    });
    probes.forEach(m => E.MOVIES.splice(E.MOVIES.indexOf(m), 1));
  });
});

