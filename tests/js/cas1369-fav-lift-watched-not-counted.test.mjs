// CAS-1369: a film whose MAIN genre is a ♥ favourite in the agent (c.styles[style].fav) ranks as if its
// score were OAM_FAV_LIFT (+5) higher — ordering and the Best-N cut only; oamOrderScore is the one
// chokepoint that applies it, never oneScoreFor/oneScore itself (the score box, "score N+" text,
// membership and alerts all stay untouched). Lee, 2026-11-20: Best N is now a hard maximum per stage —
// watched films spend a slot like any other film, and All Latest honours its Show setting too. oaFav/oaToggleFav
// are the Agent screen's own read/write pair for the ♥ switch (CAS-1368's first run writes the same field).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

function withCascades(agents, fn){
  const saved = [...E.cascades];
  E.cascades.length = 0;
  agents.forEach(a => E.cascades.push(a));
  try{ return fn(); }
  finally{ E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); }
}
function oneAgent(overrides){
  return { id:"cas1369-fixture", name:"My agent", v:2, styles:{}, combo:{}, seenAdj:{}, dismissed:[], ...overrides };
}
function styleOn(bar, extra){
  return { bar, al:{cinema:false, rent:false, stream:false}, ...extra };
}
function moodWith(overrides){
  return { ...E.oamMoodDefaultFields(), id:"t-cas1369-mood", name:"Me", ...overrides };
}
// Same convention tests/js/cas1339-agent-screen.test.mjs's own ratingForScore/scoredFilm use: a binary
// search over E.wmScaled finds a wm_user_rating landing on an exact cascadeScore, so a fixture's real score
// is asserted up front rather than assumed from the rating alone.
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
let _nextId = 91690001;
// CAS-1374's own filmWith convention adds language/cinema_release/cinema_date too — passesTasteBase (the
// stage pool's own gate, oamStagePool) excludes a film with no language at all, which only the WIL-rank
// test below actually walks through; harmless for every other test here, which never reaches that gate.
function scoredFilm(genres, score){
  const id = _nextId++;
  const m = { tmdb_id:id, title:`CAS-1369 fixture ${id}`, genres, status:["included_streaming"],
    language:"en", wm_critic_score:null, wm_user_rating: ratingForScore(score), _fixture:true,
    availability_confidence:"confirmed", cinema_release:true, cinema_date:E.TODAY,
    offers:[{service:"Amazon Prime Video", type:"sub", price:null, format:null}] };
  const got = E.cascadeScore(m);
  if(got !== score) throw new Error(`test setup: fixture ${id} cascadeScore computed ${got}, expected ${score}`);
  return m;
}
function withWatched(ids, fn){
  const saved = new Set(E.watched);
  E.watched.clear(); ids.forEach(id => E.watched.add(id));
  try{ return fn(); } finally{ E.watched.clear(); saved.forEach(x => E.watched.add(x)); }
}
// Same convention tests/js/cas1374-mood-show-reasons.test.mjs's own withMoviesAndMoods uses — oamWilCase/
// oamWilRankInMood read oneAgentCriteria()/oamMoodsListReal() (the account's own live state), not any `c`
// or mood handed to them directly, so a rank assertion needs its fixtures live in E.cascades/E.watchMoods
// too, and the real catalogue swapped out of E.MOVIES so it can never dilute a cut/rank assertion.
function withMoviesAndMoods(c, movies, moods, fn){
  const savedMovies = [...E.MOVIES];
  const savedMoods = [...E.watchMoods].map(m => ({ ...m }));
  const savedCascades = [...E.cascades];
  E.MOVIES.length = 0; movies.forEach(m => E.MOVIES.push(m));
  E.watchMoods.length = 0; moods.forEach(m => E.watchMoods.push(m));
  E.cascades.length = 0; E.cascades.push(c);
  try{ return fn(); }
  finally{
    E.MOVIES.length = 0; savedMovies.forEach(m => E.MOVIES.push(m));
    E.watchMoods.length = 0; savedMoods.forEach(m => E.watchMoods.push(m));
    E.cascades.length = 0; savedCascades.forEach(a => E.cascades.push(a));
  }
}

// ---- 1. oamOrderScore: the lift, and only the lift ------------------------------------------------------

// Lee, 2026-11-15: the ♥ ordering lift is retired — a score-sorted mood follows the score the card shows.
test("CAS-1369 (CAS-1690): the agent-level ♥ lift is retired — OAM_FAV_LIFT is gone; the list's own Favourite has no lift (CAS-2109)", () => {
  assert.equal(E.OAM_FAV_LIFT, undefined);
  assert.equal(E.OAM_FAV_BOOST, 0);
});

test("oamOrderScore is the shown score, ♥ or not", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:true }), Drama: styleOn(1, { fav:false }) } });
  const favFilm = scoredFilm(["Action"], 70);
  const plainFilm = scoredFilm(["Drama"], 70);
  assert.equal(E.oneScore(favFilm, c), 70);
  assert.equal(E.oamOrderScore(favFilm, c), 70, "no lift for a ♥ main genre");
  assert.equal(E.oamOrderScore(plainFilm, c), 70);
});

test("CAS-1369 AC1: a film with no score (-1) gets no lift either way", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:true }) } });
  const noScore = { tmdb_id:_nextId++, title:"no score", genres:["Action"], status:["included_streaming"],
    wm_user_rating:null, wm_critic_score:null, _fixture:true, availability_confidence:"confirmed", offers:[] };
  assert.equal(E.oneScore(noScore, c), -1);
  assert.equal(E.oamOrderScore(noScore, c), -1);
});

test("a ♥ favourite no longer outranks a higher-scoring non-favourite (Poor Things 88 vs Call Me by Your Name 92)", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:true }), Drama: styleOn(1, { fav:false }) } });
  const action = scoredFilm(["Action"], 88);
  const drama = scoredFilm(["Drama"], 92);
  assert.ok(E.oamOrderScore(action, c) < E.oamOrderScore(drama, c), "the higher shown score ranks first");
});

// ---- 2. oamApplyShowCap: the Best-N cut itself uses the lifted order -------------------------------------

test("the Best-N cut is by the shown score: a ♥ film below every decoy is cut", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:true }), Drama: styleOn(1, { fav:false }) } });
  const mood = moodWith({ show:"40" });
  // 40 Drama decoys, scores 90,88,...,12 (step 2) — a clean Best-40 pool on raw score alone.
  const decoys = Array.from({ length:40 }, (_, i) => scoredFilm(["Drama"], 90 - i*2));
  const weakest = decoys[decoys.length-1];   // scores 12, the last to survive on raw score
  // The ♥ Action target scores 10 — below every decoy — and with no lift it is cut; the weakest decoy stays.
  const target = scoredFilm(["Action"], 10);
  const kept = E.oamApplyShowCap([...decoys, target], mood, c, new Set());
  const keptIds = new Set(kept.map(m => m.tmdb_id));
  assert.equal(kept.length, 40);
  assert.ok(!keptIds.has(target.tmdb_id), "no lift: the ♥ film below every decoy is cut");
  assert.ok(keptIds.has(weakest.tmdb_id), "the weakest decoy keeps its slot");
});

// ---- 3. Watched films don't spend a Best-N slot ----------------------------------------------------------

// Lee, 10 Dec 2026 (CAS-2082): Best N counts UNWATCHED films only; watched films never spend a slot.
test("CAS-2082: Best 40 of 50 unwatched lists 40; top 10 watched + Include watched on -> 50 rows (40 unwatched + 10 watched)", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:false }) } });
  const mood = moodWith({ show:"40", watched:true });
  const films = Array.from({ length:50 }, (_, i) => scoredFilm(["Action"], 99 - i));
  withWatched([], () => {
    assert.equal(E.oamApplyShowCap(films, mood, c, new Set()).length, 40, "all unwatched: 40");
  });
  const watchedIds = films.slice(0, 10).map(m => m.tmdb_id);
  withWatched(watchedIds, () => {
    const kept = E.oamApplyShowCap(films, mood, c, new Set());
    assert.equal(kept.length, 50, "10 watched + 40 unwatched");
    assert.equal(kept.filter(m => !watchedIds.includes(m.tmdb_id)).length, 40);
    watchedIds.forEach(id => assert.ok(kept.some(m => m.tmdb_id === id), "watched film keeps its place"));
  });
});

test("CAS-2082: Include watched off -> 40 rows, all unwatched (the watched filter removes watched rows before the cut)", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:false }) } });
  const mood = moodWith({ show:"40", watched:false });
  const films = Array.from({ length:50 }, (_, i) => scoredFilm(["Action"], 99 - i));
  const watchedIds = films.slice(0, 10).map(m => m.tmdb_id);
  const unwatchedPool = films.filter(m => !watchedIds.includes(m.tmdb_id));
  withWatched(watchedIds, () => {
    const kept = E.oamApplyShowCap(unwatchedPool, mood, c, new Set());
    assert.equal(kept.length, 40);
  });
});

test("CAS-2082: fewer unwatched films than N -> all of them plus every watched film", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:false }) } });
  const mood = moodWith({ show:"40", watched:true });
  const films = Array.from({ length:30 }, (_, i) => scoredFilm(["Action"], 99 - i));
  const watchedIds = films.slice(0, 5).map(m => m.tmdb_id);
  withWatched(watchedIds, () => {
    assert.equal(E.oamApplyShowCap(films, mood, c, new Set()).length, 30);
  });
});

test("CAS-2082: oamWilRankInMood does not count a watched film ahead of the target", () => {
  const decoys = Array.from({ length:39 }, (_, i) => scoredFilm(["Action"], 99 - i*2));
  const target = scoredFilm(["Action"], 20);
  const watchedAhead = scoredFilm(["Action"], 50);
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:false }) } });
  const mood = moodWith({ show:"40", watched:true, favs:["Action"] });
  withMoviesAndMoods(c, [...decoys, target, watchedAhead], [mood], () => {
    withWatched([watchedAhead.tmdb_id], () => {
      assert.equal(E.filmInOneAgentMood(target, mood, c), true);
      assert.doesNotMatch(E.oamWilCase(target, c).sentence, /below its best 40/, "target is the 40th unwatched film, so it is shown");
    });
  });
});

test("All Latest honours its own Show setting: Best 20 shows at most 20 films in a stage", () => {
  const c = oneAgent({ styles: { Action: styleOn(1, { fav:false }) } });
  const mood = moodWith({ id:"releases", name:"All Latest", sort:"release", show:"20", years:1, watched:true, cinemaOnly:true, topShare:100, favs:["Action"] });   // CAS-1690: Favourite = every scored film
  assert.equal(mood.id, "releases");
  const films = Array.from({ length:30 }, (_, i) => scoredFilm(["Action"], 99 - i));
  withMoviesAndMoods(c, films, [mood], () => {
    withWatched([], () => {
      const shown = films.filter(m => E.oamFilmShownInMood(m.tmdb_id, mood, c));
      assert.equal(shown.length, 20);
      assert.ok(shown.every(m => films.indexOf(m) < 20), "the 20 best by score");
    });
  });
});

// ---- 4. oaFav / oaToggleFav: the Agent screen's own ♥ read/write -----------------------------------------

test("CAS-1369 AC3: oaFav reads c.styles[style].fav; false/absent for an untouched style", () => {
  const c = oneAgent({ styles: { Action: styleOn(50, { fav:true }), Drama: styleOn(50) } });
  assert.equal(E.oaFav(c, "Action"), true);
  assert.equal(E.oaFav(c, "Drama"), false);
  assert.equal(E.oaFav(c, "Horror"), false, "a style the agent has never touched at all");
});

test("CAS-1369 AC3: oaToggleFav flips fav without touching the bar", () => {
  withCascades([oneAgent({ styles: { War: styleOn(65) } })], () => {
    const c = E.cascades[0];
    assert.equal(E.oaFav(c, "War"), false);
    E.oaToggleFav("War");
    assert.equal(c.styles.War.fav, true, "turning ♥ on sets fav");
    assert.equal(c.styles.War.bar, 65, "turning ♥ on doesn't change the bar");
    E.oaToggleFav("War");
    assert.equal(c.styles.War.fav, false, "tapping it again clears it");
    assert.equal(c.styles.War.bar, 65);
  });
});

test("the agent's genre rows carry no ♥ toggle any more (Lee, 2026-11-15)", () => {
  const c = oneAgent({ styles: { War: styleOn(65, { fav:true }) } });
  const onHTML = E.oaRowHTML(c, "War", 3);
  assert.ok(!onHTML.includes("oarowfav"), "even an on, favourited row shows no ♥");
  const offHTML = E.oaRowHTML(oneAgent({ styles: {} }), "War", 0);
  assert.ok(!offHTML.includes("oarowfav"), "an off row carries no ♥ toggle at all");
});
