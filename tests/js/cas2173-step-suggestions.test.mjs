// CAS-2173: a Taste suggestion is only reported once the learned value reaches a different STEP (OA_COMBO_STEPS)
// than the current adjustment; a learned -2 against an applied 0 is 0 -> 0 on screen and must not count.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const STEPS = [-20, -10, -5, 0, 5, 10];
const step = v => STEPS.reduce((b, s) => Math.abs(s - v) < Math.abs(b - v) ? s : b, STEPS[0]);

function ratingForScore(target){
  let lo = 0, hi = 100;
  for(let i = 0; i < 60; i++){ const mid = (lo + hi) / 2; if(Math.round(E.wmScaled(mid)) < target) lo = mid; else hi = mid; }
  let v = hi;
  for(let i = 0; i < 2000 && Math.round(E.wmScaled((v/10)*10)) !== target; i++) v += 0.01;
  return v / 10;
}
let _id = 92173001;
function dislikedFilm(){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2173 fixture ${id}`, genres:["Science Fiction","Comedy"], status:["included_streaming"],
    wm_critic_score:null, wm_user_rating: ratingForScore(50), _fixture:true, availability_confidence:"confirmed",
    offers:[{service:"Amazon Prime Video", type:"sub", price:null, format:null}] };
  return m;
}
const SETS = ["watched","disliked","indifferent","wowed","enjoyed","blocked"];
const KEY = "Science Fiction|Comedy";
function run(n, mutate, fn){
  const saved = {}; SETS.forEach(k => { saved[k] = new Set(E[k]); E[k].clear(); });
  const films = Array.from({length:n}, dislikedFilm);
  films.forEach(m => { E.MOVIES.push(m); E.watched.add(m.tmdb_id); E.disliked.add(m.tmdb_id); });
  E.invalidateComputeCaches();
  const savedC = [...E.cascades];
  const c = { id:"cas2173", name:"A", v:2, combo:{}, seenAdj:{}, dismissed:[], styles:{ "Science Fiction": {bar:60, al:{cinema:false,rent:false,stream:false}} } };
  E.cascades.length = 0; E.cascades.push(c);
  try{ if(mutate) mutate(c); return fn(c); }
  finally{
    films.forEach(m => { const i = E.MOVIES.indexOf(m); if(i !== -1) E.MOVIES.splice(i, 1); });
    SETS.forEach(k => { E[k].clear(); saved[k].forEach(id => E[k].add(id)); });
    E.cascades.length = 0; savedC.forEach(x => E.cascades.push(x));
    E.invalidateComputeCaches();
  }
}
const has = () => E.tasteRecs().some(r => r.keys.some(k => k.key === KEY));

test("CAS-2173 AC1: applied 0 -> reported only when the learned value reaches a different step", () => {
  let sawSame = false, sawDiff = false;
  for(let n = 2; n <= 14; n++){
    run(n, null, () => {
      const learned = E.oneComboAdj(KEY);
      const same = step(learned) === step(0);
      assert.equal(has(), !same, `n=${n} learned=${learned}`);
      if(same) sawSame = true; else sawDiff = true;
    });
  }
  assert.ok(sawSame && sawDiff, "the sweep covers both a same-step and a different-step learned value");
});

test("CAS-2173 AC1: a skipped value on the same step as the learned one hides it; a different step shows it", () => {
  for(let n = 2; n <= 14; n++){
    const learned = run(n, null, () => E.oneComboAdj(KEY));
    if(step(learned) === step(0)) continue;
    const sameStepAsLearned = step(learned) === 0 ? 0 : step(learned);
    run(n, c => { c.skipped = { [KEY]: sameStepAsLearned }; }, () => assert.equal(has(), false, `n=${n} skipped on learned's step`));
    run(n, c => { c.skipped = { [KEY]: 10 }; }, () => assert.equal(has(), step(learned) !== 10, `n=${n} skipped on another step`));
  }
});

test("CAS-2173 AC1: applied -5, learned on the same step -> nothing; apply keeps the exact learned value", () => {
  for(let n = 2; n <= 14; n++){
    run(n, c => { c.applied = { [KEY]: -5 }; c.appliedSeeded = true; }, c => {
      const learned = E.oneComboAdj(KEY);
      assert.equal(has(), step(learned) !== -5, `n=${n} learned=${learned}`);
      if(has()){ E.tasteApply("Science Fiction"); assert.equal(c.applied[KEY], learned); }
    });
  }
});
