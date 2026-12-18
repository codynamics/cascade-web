// CAS-2296: Find's "Where it lists" gave "Its status is Premium." for a film at Premium status while the
// Premium window is off — a stage the member can't see. It now says why, and offers Open Status tracking (CAS-2299 renamed from Where & when).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("CAS-2296: a Premium-status film with the Premium window off gets a plain reason and an Open Where & when button", () => {
  const c = { id:"cas2296-fixture", name:"Agent", v:2,
    styles:{ Action:{ bar:1, al:{cinema:false,rent:false,stream:false} } }, combo:{} };
  const mood = { ...E.oamMoodDefaultFields(), id:"t-cas2296-mood", name:"Me", favs:["Action"], show:"all" };
  const film = { tmdb_id:91760001, title:"CAS-2296 fixture", genres:["Action"], status:["pvod"], language:"en",
    wm_critic_score:null, wm_user_rating:9, _fixture:true, availability_confidence:"confirmed",
    offers:[{service:"Apple TV", type:"buy", price:30, format:"HD"}], cinema_release:true, cinema_date:"2026-06-01" };
  const savedMovies=[...E.MOVIES], savedMoods=[...E.watchMoods].map(m=>({...m})), savedC=[...E.cascades];
  const savedPrefs=E.watchPrefs;
  E.MOVIES.length=0; E.MOVIES.push(film);
  E.watchMoods.length=0; E.watchMoods.push(mood);
  E.cascades.length=0; E.cascades.push(c);
  E.setWatchPrefs({ ...savedPrefs, premium:{ list:false, notify:false } });
  try{
    const r = E.oamWilCase(film, c);
    assert.match(r.sentence, /Premium stage \(buy or rent early\)/);
    assert.match(r.sentence, /switched off in Status tracking\. It will show once it moves on to Standard Rent/);
    assert.doesNotMatch(r.sentence, /Its status is/);
    assert.equal(r.buttons.length, 1);
    assert.equal(r.buttons[0].label, "Open Status tracking");
  } finally {
    E.setWatchPrefs(savedPrefs);
    E.MOVIES.length=0; savedMovies.forEach(m=>E.MOVIES.push(m));
    E.watchMoods.length=0; savedMoods.forEach(m=>E.watchMoods.push(m));
    E.cascades.length=0; savedC.forEach(a=>E.cascades.push(a));
  }
});
