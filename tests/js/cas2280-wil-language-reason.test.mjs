// CAS-2280: Database's "Where it lists" says the real reason for a film in a language the member has off
// (language name + one "Open Languages" button, never an "Add it to" button), and "You've watched it." for a
// rated film its list leaves out. The "not shown right now" fallback stays for anything else.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

function criteria(){
  return { id:"cas2280-fixture", name:"Agent", v:2,
    styles:{ Action:{ bar:1, al:{cinema:false,rent:false,stream:false} } }, combo:{} };
}
function mood(){
  return { ...E.oamMoodDefaultFields(), id:"t-cas2280-mood", name:"Partner", favs:["Action"] };
}
let _id = 92800001;
function film(overrides){
  return { tmdb_id:_id++, title:"CAS-2280 fixture", genres:["Action"], status:["included_streaming"],
    language:"ko", wm_critic_score:null, wm_user_rating:9, _fixture:true, availability_confidence:"confirmed",
    offers:[{service:"Amazon Prime Video", type:"sub", price:null, format:null}],
    cinema_release:true, cinema_date:E.TODAY, ...overrides };
}
function withLangs(langs, fn){
  const saved = E.tasteBase.langs;
  E.tasteBase.langs = langs;
  try{ return fn(); } finally { E.tasteBase.langs = saved; }
}

test("CAS-2280 AC1/AC2: language off gives the language reason + Open Languages; on gives the normal answer", () => {
  const c = criteria(), f = film({});
  const savedMovies=[...E.MOVIES], savedMoods=[...E.watchMoods], savedCasc=[...E.cascades];
  E.MOVIES.length=0; E.MOVIES.push(f);
  E.watchMoods.length=0; E.watchMoods.push(mood());
  E.cascades.length=0; E.cascades.push(c);
  try{
    withLangs(["en"], () => {
      const r = E.oamWilCase(f, c);
      assert.match(r.sentence, /Not listed\.<\/span> It's in Korean, which isn't one of your languages\./);
      assert.equal(r.buttons.length, 1);
      assert.equal(r.buttons[0].label, "Open Languages");
      assert.equal(r.buttons[0].action, "openLanguages()");
    });
    withLangs(["en","ko"], () => {
      const r = E.oamWilCase(f, c);
      assert.doesNotMatch(r.sentence, /isn't one of your languages/);
    });
  } finally {
    E.MOVIES.length=0; savedMovies.forEach(m=>E.MOVIES.push(m));
    E.watchMoods.length=0; savedMoods.forEach(m=>E.watchMoods.push(m));
    E.cascades.length=0; savedCasc.forEach(a=>E.cascades.push(a));
  }
});

test("CAS-2280 AC3: a rated film its list leaves out says You've watched it., with no button", () => {
  const c = criteria(), f = film({ language:"en" });
  const m = { ...mood(), watched:true };
  const savedMovies=[...E.MOVIES], savedMoods=[...E.watchMoods], savedCasc=[...E.cascades];
  E.MOVIES.length=0; E.MOVIES.push(f);
  E.watchMoods.length=0; E.watchMoods.push(m);
  E.cascades.length=0; E.cascades.push(c);
  const savedSearch = E.watchSearch.stream;
  E.watchSearch.stream = "zzz-does-not-match-the-fixture-title";   // keeps it off the page, as the fallback test does
  E.watched.add(f.tmdb_id);
  try{
    withLangs([], () => {
      const r = E.oamWilCase(f, c);
      assert.match(r.sentence, /You've watched it\./);
      assert.equal(r.buttons.length, 0);
    });
  } finally {
    E.watched.delete(f.tmdb_id);
    E.watchSearch.stream = savedSearch;
    E.MOVIES.length=0; savedMovies.forEach(x=>E.MOVIES.push(x));
    E.watchMoods.length=0; savedMoods.forEach(x=>E.watchMoods.push(x));
    E.cascades.length=0; savedCasc.forEach(a=>E.cascades.push(a));
  }
});

test("CAS-2280 AC4: with English only, no catalogue film failing passesTasteBase is offered an Add it to button", () => {
  const c = criteria();
  const savedMoods=[...E.watchMoods], savedCasc=[...E.cascades];
  E.watchMoods.length=0; E.watchMoods.push(mood());
  E.cascades.length=0; E.cascades.push(c);
  try{
    withLangs(["en"], () => {
      let checked = 0;
      for(const m of E.MOVIES){
        if(E.passesTasteBase(m)) continue;
        const r = E.oamWilCase(m, c);
        checked++;
        assert.ok(!r.buttons.some(b => /^Add it to/.test(b.label)), `${m.title} (${m.language}) offered ${r.buttons.map(b=>b.label)}`);
        assert.ok(r.buttons.every(b => b.label==="Open Languages"), `${m.title}: only Open Languages is offered`);
      }
      assert.ok(checked > 0, "the catalogue holds non-English films");
    });
  } finally {
    E.watchMoods.length=0; savedMoods.forEach(x=>E.watchMoods.push(x));
    E.cascades.length=0; savedCasc.forEach(a=>E.cascades.push(a));
  }
});
