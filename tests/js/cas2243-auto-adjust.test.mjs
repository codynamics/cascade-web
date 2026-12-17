// CAS-2243: Cascade applies learned adjustments automatically (25x both ways); a member-set combo keeps its value.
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
let _id = 92243001;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2243 fixture ${id}`, genres, status:["included_streaming"],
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
const agent = () => ({ id:"cas2243", name:"A", v:2, combo:{}, seenAdj:{}, dismissed:[],
  styles:{ "Science Fiction": {bar:60, al:{cinema:false,rent:false,stream:false}} } });
const dislikes = n => Array.from({length:n}, () => [scoredFilm(["Science Fiction","Thriller"], 50), "disliked"]);


test("CAS-2243 (a): youScore gives -5 at d = -0.2 and +5 at d = +0.2", () => {
  // one pair, n=100 so the lean is ~ its own sum/n; b chosen so d = lean - b is exactly +-0.2
  const mk = d => E.youScore({pub:50, pairs:[{sum:(0.5+d)*1e9, n:1e9}], b:0.5});
  assert.equal(Math.round(mk(-0.2).adj), -5);
  assert.equal(Math.round(mk(0.2).adj), 5);
  assert.ok(Math.abs(mk(-0.2).adj + mk(0.2).adj) < 1e-3, "symmetric");
});

test("CAS-2243 (b): oneAppliedPoints equals oneComboAdj for a non-overridden combo, even when c.applied holds another value", () => {
  withVerdicts(dislikes(3), () => withAgent(agent(), () => {
    const c = E.cascades[0], key = "Science Fiction|Thriller";
    const learned = E.oneComboAdj(key);
    assert.ok(learned < 0);
    c.applied = {[key]: 7}; c.appliedSeeded = true; c.skipped = {[key]: learned};
    assert.equal(E.oneAppliedPoints(c, key), learned);
    const m = scoredFilm(["Science Fiction","Thriller"], 80);
    const part = E.oneScoreParts(m, c).parts.find(p => p.other === "Thriller");
    assert.equal(part.points, learned);
    assert.equal(E.oneScore(m, c), Math.max(1, Math.min(99, Math.round(80 + learned))) );
  }));
});

test("CAS-2243 (c): an overridden combo keeps its value after new verdicts", () => {
  const key = "Science Fiction|Thriller";
  withAgent(agent(), () => {
    const c = E.cascades[0]; c.combo[key] = 5;
    withVerdicts(dislikes(2), () => {
      assert.equal(E.oaComboStats(c, "Science Fiction").find(r => r.key === key).points, 5);
    });
    withVerdicts(dislikes(6), () => {
      const r = E.oaComboStats(c, "Science Fiction").find(r => r.key === key);
      assert.equal(r.points, 5); assert.equal(r.overridden, true);
      assert.ok(r.learned < 0, "Cascade still learns underneath");
      assert.equal(E.oneScoreParts(scoredFilm(["Science Fiction","Thriller"], 80), c).parts[0].points, 5);
    });
  });
});

test("CAS-2243 (d): tasteRecs() is empty, and Taste has no suggestion controls", () => {
  withVerdicts(dislikes(6), () => withAgent(agent(), () => {
    assert.equal(E.tasteRecs().length, 0);
    const body = { innerHTML: "" };
    E.window.document.getElementById = id => (id === "agentsBody" ? body : null);
    try{ E.renderOneAgentScreen(E.cascades[0]); } finally { E.window.document.getElementById = null; }
    assert.ok(!/to review|>Apply<|>Skip<|oaprop/.test(body.innerHTML));
  }));
});

test("CAS-2243: activity — N counts non-overridden combos whose step moved since the 7-day-old entry", () => {
  withVerdicts(dislikes(6), () => withAgent(agent(), () => {
    const c = E.cascades[0], key = "Science Fiction|Thriller";
    const old = new Date(); old.setDate(old.getDate()-7);
    const iso = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
    E.adjHist = [{d: iso(old), v: {[key]: 10}}];
    const a = E.adjActivity();
    assert.equal(a.n, 1); assert.equal(a.byGenre["Science Fiction"], 1);   // CAS-2264: a count of adjustments, not points
     assert.ok(a.sig);
    c.combo[key] = 5;   // set by the member: no longer counted
    assert.equal(E.adjActivity().n, 0);
    E.adjHist = [];
  }));
});

// CAS-2250: the "learned more" signature describes the changes (combination @ step), never the day.
test("CAS-2250: signature has no date; dismissed card/dot stay hidden next day and when a change leaves the window", () => {
  const A = (...e) => ({n: e.length, sig: e.join(",")});
  const seen = A("Action|Crime@5", "Action|Thriller@-5").sig;
  assert.equal(E.adjHasNew(A("Action|Crime@5", "Action|Thriller@-5"), seen), false);   // (1) next day, nothing new: same signature
  assert.equal(E.adjHasNew(A("Action|Crime@5"), seen), false);                          // (2) an older change left the 7-day window
  assert.equal(E.adjHasNew({n:0, sig:""}, seen), false);
  assert.equal(E.adjHasNew(A("Action|Crime@5", "Drama|Thriller@5"), seen), true);       // (3) a new combination changed step
  assert.equal(E.adjHasNew(A("Action|Crime@10", "Action|Thriller@-5"), seen), true);    // (4) a listed combination moved further
  assert.equal(E.adjHasNew(A("Action|Crime@5"), ""), true);                             // never dismissed
});

test("CAS-2250 (5): a value stored in the old date format does not break anything", () => {
  const legacy = "2026-12-17:Action|Adventure,Action|Crime";
  const A = (...e) => ({n: e.length, sig: e.join(",")});
  assert.equal(E.adjHasNew(A("Action|Adventure@5", "Action|Crime@-5"), legacy), false);
  assert.equal(E.adjHasNew(A("Action|Adventure@5", "Drama|Thriller@5"), legacy), true);
  assert.equal(E.adjHasNew(A("Action|Crime@5"), 42), true);   // non-string stored value
});

test("CAS-2250: real adjActivity signature carries no date and is stable across days", () => {
  withVerdicts(dislikes(6), () => withAgent(agent(), () => {
    const key = "Science Fiction|Thriller";
    const old = new Date(); old.setDate(old.getDate()-7);
    const iso = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
    E.adjHist = [{d: iso(old), v: {[key]: 10}}];
    const a = E.adjActivity();
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(a.sig) && /@-?\d+/.test(a.sig));
    const next = new Date(); next.setDate(next.getDate()-1); E.adjHist = [{d: iso(next.setDate(next.getDate()-6) && next), v: {[key]: 10}}];
    assert.equal(E.adjActivity().sig, a.sig);
    assert.equal(E.adjHasNew(E.adjActivity(), a.sig), false);
    E.adjHist = [];
  }));
});
