// CAS-2287: the open card's score sentence never says "+0 from your ratings" / "(+0)" unless parts cancel out.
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
let _id = 90628701;
function scoredFilm(genres, score){
  const id = _id++;
  const m = { tmdb_id:id, title:`CAS-2287 fixture ${id}`, genres, status:["included_streaming"],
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
const agent = combo => ({ id:"cas2287-fixture", name:"My agent", v:2, styles:{}, combo, seenAdj:{}, dismissed:[] });

test("CAS-2287 AC1: every part 0 and score = Public reads the new sentence", () => {
  withCascades([agent({ "Western|Documentary": 0 })], () => {
    assert.equal(E.oneScoreTextHTML(scoredFilm(["Western","Documentary"], 87)),
      `<span class="qonetext">Score 87 = Public; your ratings don't move it</span>`);
  });
});

test("CAS-2287 AC2: a moving score lists only the parts that move it", () => {
  withCascades([agent({ "Western|Documentary": 0, "Western|Comedy": -6 })], () => {
    // CAS-2288: only the film's one sub-genre (first two genres) counts, so the other pair is never listed.
    const html = E.oneScoreTextHTML(scoredFilm(["Western","Comedy","Documentary"], 80));
    assert.ok(html.includes("from your ratings on Western + Comedy (−"), html);
    assert.ok(!html.includes("Documentary"), html);
    assert.ok(!html.includes("(+0)"), html);
  });
});

test("CAS-2287 AC2b: (CAS-2288) the one sub-genre pair is listed with its value", () => {
  withCascades([agent({ "Western|Documentary": 3, "Western|Comedy": -3 })], () => {
    const html = E.oneScoreTextHTML(scoredFilm(["Western","Documentary","Comedy"], 80));
    assert.ok(html.includes("Western + Documentary (+3)") && !html.includes("Comedy"), html);
  });
});

test("CAS-2287 AC3: a film with no combination parts keeps its present sentence", () => {
  withCascades([agent({})], () => {
    assert.equal(E.oneScoreTextHTML(scoredFilm(["Documentary"], 62)),
      `<span class="qonetext">Score 62 = Public; no ratings on its combinations yet</span>`);
  });
});

test("CAS-2287 AC4: no film in the built catalogue shows +0 text unless parts cancel out", () => {
  withCascades([agent({})], () => {
    let checked = 0;
    for(const m of E.MOVIES){
      const html = E.oneScoreTextHTML(m);
      checked++;
      assert.ok(!html.includes("+0 from your ratings"), `${m.title}: ${html}`);
      assert.ok(!html.includes("(+0)") && !html.includes("(−0)"), `${m.title}: ${html}`);
    }
    assert.ok(checked > 0);
    const bb = E.MOVIES.find(m => m.title === "Becoming Bulletproof");
    if(bb && E.oneScoreParts(bb).value === E.cascadeScore(bb) && E.oneScoreParts(bb).parts.length){
      assert.match(E.oneScoreTextHTML(bb), /your ratings don't move it/);
    }
  });
});
