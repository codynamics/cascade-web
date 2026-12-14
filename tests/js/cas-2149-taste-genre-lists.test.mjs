// CAS-2149: taste counts only lists that select genres (By genre with genres picked).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const al = (o) => ({ cinema:false, rent:false, stream:false, ...o });
const agent = () => ({ id:"cas2149", name:"Max", v:2, styles:Object.fromEntries(E.ALL_GENRES.map(g => [g, { bar:0, al:al() }])), combo:{}, seenAdj:{}, dismissed:[] });
const list = (id, name, o) => ({ v2:true, id, name, handOnly:false, watched:false, cinemaOnly:false, styles:[], favs:[], topShare:null,
  ages:[], awards:"any", years:0, show:"all", sort:"score", in:[], out:[], svc:null, people:"", ...o });

function run(lists, fn){
  const savedL = [...E.watchMoods], savedC = [...E.cascades];
  E.watchMoods.length = 0; lists.forEach(m => E.watchMoods.push(m));
  const c = agent(); E.cascades.length = 0; E.cascades.push(c);
  try{ return fn(c); }
  finally { E.watchMoods.length = 0; savedL.forEach(m => E.watchMoods.push(m)); E.cascades.length = 0; savedC.forEach(a => E.cascades.push(a)); }
}
const RELEASES = list("releases", "Cinema releases", { cinemaOnly:true });

test("CAS-2149 AC1: service/no-genre, phrase and empty lists contribute no genres; By-genre contributes its picks", () => {
  const stan = list("stan", "Stan", { svc:["Stan"] });
  const phrase = list("ph", "Phrase", { people:"nolan", find:"phrase" });
  const empty = list("em", "Empty", { handOnly:true, find:"empty" });
  const me = list("me", "Me", { styles:["Action","Comedy"], favs:["Action"] });
  run([RELEASES, stan, phrase, empty], c => {
    assert.equal(E.oaUsedGenres(c).size, 0);
  });
  run([RELEASES, stan, phrase, empty, me], c => {
    assert.equal([...E.oaUsedGenres(c)].sort().join(), "Action,Comedy");
    assert.ok(E.oaComputeUnused(c).has("Horror"));
    const L = E.oaGenreLists(c, "Horror");
    assert.equal(L.incl.length + L.fav.length, 0);
  });
});
