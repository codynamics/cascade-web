// CAS-2281: "Where it lists" never blames a search-phrase list (e.g. an actor) for a film that doesn't match the
// phrase; a film that does match but is kept out by age/awards/years still names the list and that rule.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

function criteria(){
  return { id:"cas2281-fixture", name:"Agent", v:2,
    styles:{ Action:{ bar:1, al:{cinema:false,rent:false,stream:false} } }, combo:{} };
}
let _id = 92810001;
function film(overrides){
  return { tmdb_id:_id++, title:"CAS-2281 fixture", genres:["Action"], status:["included_streaming"],
    wm_critic_score:null, wm_user_rating:9, _fixture:true, availability_confidence:"confirmed",
    cast:["Someone Else"], director:"", age_rating:"M",
    offers:[{service:"Amazon Prime Video", type:"sub", price:null, format:null}], ...overrides };
}
function withMoods(moods, fn){
  const saved = [...E.watchMoods];
  E.watchMoods.length = 0; E.watchMoods.push(...moods);
  try{ return fn(); } finally { E.watchMoods.length = 0; saved.forEach(m => E.watchMoods.push(m)); }
}
const list = () => ({ ...E.oamMoodDefaultFields(), id:"t-cas2281", name:"Cate Blanchett", people:"Cate Blanchett", ages:["G"] });

test("CAS-2281 AC1: a film without the searched actor never names that list", () => {
  const c = criteria(), f = film({});
  withMoods([list()], () => {
    assert.equal(E.oamWilMoodGateReason(f, c, "Action"), null);
  });
});

test("CAS-2281 AC2: a film with the actor that the list leaves out on age still names the list and that rule", () => {
  const c = criteria(), f = film({ cast:["Cate Blanchett"] });
  withMoods([list()], () => {
    const r = E.oamWilMoodGateReason(f, c, "Action");
    assert.match(r, /Not shown in Cate Blanchett:<\/span> it's rated M and this list shows G\./);
  });
});

test("CAS-2281 AC3: the PEOPLE filter sentence is gone", () => {
  const c = criteria(), f = film({});
  withMoods([list()], () => {
    assert.doesNotMatch(String(E.oamWilMoodGateReason(f, c, "Action")), /PEOPLE/);
  });
});
