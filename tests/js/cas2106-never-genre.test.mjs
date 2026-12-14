// CAS-2106: a Never genre leaves a film out of Cinema releases, alerts and suggestions; using it in a list clears it.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const horror = { tmdb_id: 90620001, title: "CAS-2106 horror", genres: ["Horror","Thriller"], _fixture: true };
const drama = { tmdb_id: 90620002, title: "CAS-2106 drama", genres: ["Drama"], _fixture: true };
function withAgent(styles, fn){
  const saved = [...E.cascades];
  E.cascades.length = 0;
  E.cascades.push({ id:"cas2106", name:"Me", v:2, styles, combo:{}, seenAdj:{}, dismissed:[] });
  try{ return fn(); }
  finally{ E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); E.genresNever.clear(); }
}
const on = { bar: 0, al: { cinema: true, rent: false, stream: false } };

test("CAS-2106: filmHasNeverGenre matches any of a film's genres", () => {
  E.genresNever.clear();
  assert.equal(E.filmHasNeverGenre(horror), false);
  E.genresNever.add("Thriller");
  assert.equal(E.filmHasNeverGenre(horror), true);
  assert.equal(E.filmHasNeverGenre(drama), false);
  E.genresNever.clear();
});

test("CAS-2106: a Never genre switches off alerts for its films", () => {
  withAgent({ Horror: on, Drama: on }, () => {
    assert.equal(E.oneAgentAlerts(horror, "cinema"), true);
    E.genresNever.add("Horror");
    assert.equal(E.oneAgentAlerts(horror, "cinema"), false);
    assert.equal(E.oneAgentAlerts(drama, "cinema"), true);
  });
});

test("CAS-2106: genresNeverClearUsed drops a Never that an own list now switches on", () => {
  withAgent({ Horror: { bar: 0, al: {} } }, () => {
    // CAS-2149: a genre counts as used only when a By-genre list explicitly picks it.
    E.watchMoods.push({ v2:true, id:"cas2106l", name:"L", handOnly:false, watched:false, cinemaOnly:false, styles:["Horror"], favs:[], svc:null, people:"" });
    const used = E.oaUsedGenres();
    assert.ok(used.size > 0, "fixture: at least one genre is on in an own list");
    const g = [...used][0];
    E.genresNever.add(g);
    E.genresNeverClearUsed();
    assert.equal(E.genreIsNever(g), false);
    E.watchMoods.pop();
  });
});
