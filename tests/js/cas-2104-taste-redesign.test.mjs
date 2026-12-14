// CAS-2104: Taste redesign — own lists only, Favourites-first order, one card style, suggestion tag, Lists and
// Alerts rows, activity-ordered sub-genres. Drives the real engine (tests/js/engine.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const al = (o) => ({ cinema:false, rent:false, stream:false, ...o });
const agent = (styles) => ({ id:"cas2104", name:"Max", v:2, styles: styles || {}, combo:{}, seenAdj:{}, dismissed:[] });
const list = (id, name, o) => ({ v2:true, id, name, handOnly:false, watched:false, cinemaOnly:false, styles:[], favs:[], topShare:null,
  ages:[], awards:"any", years:0, show:"all", sort:"score", in:[], out:[], svc:null, people:"", ...o });

function withLists(lists, fn){
  const saved = [...E.watchMoods];
  E.watchMoods.length = 0; lists.forEach(m => E.watchMoods.push(m));
  try{ return fn(); } finally { E.watchMoods.length = 0; saved.forEach(m => E.watchMoods.push(m)); }
}
function withCascade(c, fn){
  const saved = [...E.cascades]; E.cascades.length = 0; E.cascades.push(c);
  try{ return fn(c); } finally { E.cascades.length = 0; saved.forEach(a => E.cascades.push(a)); }
}
function renderScreen(c){
  const body = { innerHTML: "" };
  E.window.document.getElementById = (id) => (id === "agentsBody" ? body : null);
  try{ E.renderOneAgentScreen(c); } finally { E.window.document.getElementById = null; }
  return body.innerHTML;
}
const RELEASES = list("releases", "Cinema releases", { cinemaOnly:true });
const ME = list("me", "Me", { styles:["Action","Science Fiction"], favs:["Action","Science Fiction"] });
const PARTNER = list("partner", "Partner", { styles:["Comedy","Romance"] });

test("CAS-2104 AC1: only genres on in an own list are used; Cinema releases never adds one", () => {
  withLists([RELEASES, ME, PARTNER], () => withCascade(agent(Object.fromEntries(E.ALL_GENRES.map(g => [g, { bar:0, al:al() }]))), c => {
    const used = E.oaUsedGenres(c);
    assert.deepEqual([...used].sort(), ["Action","Comedy","Romance","Science Fiction"]);
    assert.ok(E.oaComputeUnused(c).has("Horror"));
    const html = renderScreen(c);
    assert.ok(!html.split('id="oaUnused"')[0].includes('data-style="Horror"'), "Horror only in the collapsed group");
  }));
});

test("CAS-2104 AC2: Favourites first, then others by rating count, ties A-Z", () => {
  withLists([RELEASES, ME, PARTNER], () => withCascade(agent(), c => {
    const order = [...E.oaComputeOrder(c)];
    assert.deepEqual(order.slice(0, 4), ["Action","Science Fiction","Comedy","Romance"], "Favourites, then A-Z at zero ratings");
    assert.ok(order.indexOf("Romance") < order.indexOf("Horror"), "listed genres come before the unused group");
  }));
});

test("CAS-2104: collapsed header — heart, list names, no alert text, bell only when on; ✦ tag when suggestions", () => {
  withLists([RELEASES, ME, PARTNER], () => withCascade(agent({ Action: { bar:0, al:al({cinema:true}) } }), c => {
    const on = E.oaRowHTML(c, "Action", 8, false);
    assert.ok(on.includes("oaheart") && on.includes("8 ratings · Me") && on.includes("oabell"), on);
    const off = E.oaRowHTML(c, "Comedy", 3, false);
    assert.ok(!off.includes("oaheart") && !off.includes("oabell") && !off.includes("No alerts") && off.includes("3 ratings · Partner"), off);
  }));
  const four = ["Me","A","B","C"].map((n,i) => list("l"+i, n, { styles:["Drama"] }));
  withLists([RELEASES, ...four], () => withCascade(agent(), c => {
    assert.ok(E.oaRowHTML(c, "Drama", 2, false).includes("2 ratings · 4 lists"));
  }));
});

test("CAS-2104: the open genre has a plain-text Lists row (Favourites first, off in N) and an Alerts row of three switches", () => {
  const others = list("fam", "Family", { styles:["Action"] });
  const off = list("kids", "Kids", { styles:["Drama"] });
  withLists([RELEASES, ME, others, off], () => withCascade(agent(), c => {
    const html = E.oaOpenBodyHTML(c, "Action");
    assert.ok(html.includes("oalistsrow") && html.includes("♥ Me") && html.includes("Family") && html.includes("off in 1"), html);
    assert.ok(html.indexOf("♥ Me") < html.indexOf("Family"), "Favourites first");
    assert.ok(!html.includes("oachip oalist") && html.includes("openOamMoodSheetFor('me')"), "names open the list sheet");
    assert.equal((html.match(/class="oachip[ "]/g) || []).length, 3);
  }));
});

test("CAS-2104 AC6: suggestions in genres in none of the own lists are ignored", () => {
  withLists([RELEASES, ME], () => withCascade(agent(), c => {
    assert.ok(!E.tasteRecs().some(r => !E.oaUsedGenres(c).has(r.style)), "no rec for an unused genre");
  }));
  withLists([RELEASES], () => withCascade(agent(), () => {
    assert.equal(E.tasteRecs().length, 0, "no own lists: nothing is in a list, so no suggestions");
  }));
});

test("CAS-2104 AC5: sub-genres list suggestion, then rated, then the rest behind 'Show the others (N)'", () => {
  withLists([RELEASES, ME], () => withCascade(agent(), c => {
    const html = E.oaAdjustSectionHTML(c, "Action");
    const rows = E.oaComboStats(c, "Action");
    const rated = rows.filter(r => r.n > 0 || r.overridden || r.never).length;
    const others = rows.length - rated;
    if(others) assert.ok(html.includes(`Show the others (${others})`), "link names the hidden count");
    else assert.ok(!html.includes("Show the others"));
    assert.ok((html.match(/class="oacrow/g) || []).length === rated);
    E.oaToggleShowAllAdj();
    assert.ok((E.oaAdjustSectionHTML(c, "Action").match(/class="oacrow/g) || []).length === rows.length, "the link reveals the rest");
  }));
});
