// CAS-2085: the Watch Taste card reads tasteRecs() only (same source as the Taste nav dot and recommendations card).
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
let _id = 92085001;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2085 fixture ${id}`, genres, status:["included_streaming"],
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
const agent = () => ({ id:"cas2085", name:"A", v:2, combo:{}, seenAdj:{}, dismissed:[],
  styles:{ "Science Fiction": {bar:60, al:{cinema:false,rent:false,stream:false}} } });
const dislikes = n => Array.from({length:n}, () => [scoredFilm(["Science Fiction","Thriller"], 50), "disliked"]);


const CREATED = "2026-11-01T10:00:00Z", NOW = Date.parse("2026-12-12T00:00:00Z");
const decide = (adj, seen = { rem: 0, taste: "" }) => E.rnudgeDecide({ signedIn: true, now: NOW, createdAt: CREATED, ratings: 12, adj,
  seen, tutorialShownThisVisit: false, cardShownThisVisit: false, blocked: false });

test("CAS-2085 AC1: a pair whose applied value equals the learned value gives no taste card", () => {
  withVerdicts(dislikes(12), () => {
    const c = agent();
    withAgent(c, () => {
      E.tasteSeedApplied(c);
      assert.equal(E.tasteRecs().length, 0);
      assert.notEqual(decide(E.rnudgeBestAdjustment()), "taste");   // CAS-2247: a small learned value is reported but is under RNUDGE_MIN_PTS
    });
  });
});


test("CAS-2085 AC2 (CAS-2247): the learned adjustment gives the card; text names the pair, N = |learned|, signature = key:learned", () => {
  withVerdicts(dislikes(12), () => {
    const c = agent();
    withAgent(c, () => {
      assert.equal(E.tasteRecs().length, 0, "tasteRecs stays empty");
      const adj = E.rnudgeBestAdjustment();
      assert.ok(adj, "a learned adjustment is reported");
      const key = adj.sig.slice(0, adj.sig.lastIndexOf(":"));
      assert.equal(E.oneComboAdj(key), adj.pts, "the points are the learned value for the signature's key");
      const n = Math.abs(adj.pts);
      assert.equal(adj.sig, `${key}:${adj.pts}`);
      assert.match(adj.text, new RegExp(`${n} from your ratings`));
      assert.match(adj.text, /^Sci-Fi|^Science Fiction|^Sci/);
      assert.equal(decide(adj), n >= E.RNUDGE_MIN_PTS ? "taste" : null);
      assert.equal(decide(adj, { rem: 0, taste: adj.sig }), null);
      if(n >= E.RNUDGE_MIN_PTS){
        assert.equal(decide(adj, { rem: 0, taste: true }), "taste");
        assert.equal(decide(adj, { rem: 0, taste: "Other|Pair:3" }), "taste");
      }
    });
  });
});
