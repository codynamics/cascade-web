// ONBV2-C01, C02, C04 (CAS-1924): the lists onboarding makes. Drives the app's own oneAgentBuildDraft from a
// seeded onboarding answer set; no network, no account.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function draftFor(E, {favs = [], off = [], partner = "no", children = "no", age = "18plus"} = {}){
  E.prefs.touched = true;
  const picks = {};
  E.ONE_AGENT_SETUP_STYLES.forEach(g => { if(off.includes(g)) return; picks[g] = favs.includes(g) ? "fav" : "incl"; });
  E.setOafState({
    where: new Set(["cinema", "rent", "stream"]), favs: picks, age, partner, children,
    together: {}, togetherInit: false, family: {}, familyInit: false, name: "", topSvc: null, person: "",
  });
  return E.oneAgentBuildDraft();
}
const moodOf = (d, id) => d.moods.find(m => m.id === id);

test("ONBV2-C01: Cinema releases is the pinned list: only-cinema-releases on, How far back 1 year, every genre Include", () => {
  const E = loadEngine();
  const [g0, g1, g2] = E.ONE_AGENT_SETUP_STYLES;
  const d = draftFor(E, {favs: [g0], off: [g1]});
  assert.equal(d.moods[0].id, "releases", "Cinema releases is first (pinned)");
  const r = moodOf(d, "releases");
  assert.equal(r.name, "Cinema releases");
  assert.equal(r.cinemaOnly, true, "only-cinema-releases setting on");
  assert.equal(r.years, 3, "How far back = 3 years");
  assert.equal(r.styles.length, 0, "no genre filter: every genre Include, none Off or Favourite on this list");
  assert.ok(!(r.favs && r.favs.length), "onboarding Favourites are not carried onto Cinema releases");
  // A genre Off in onboarding stays Include here (the list has no genre restriction).
  assert.ok(!r.styles.includes(g1));
  // Only Upcoming and In cinemas films: a non-cinema film fails the list's rule.
  assert.equal(E.oamFilmMeetsMoodRules({cinema_release: false}, r) === true, false);
});

test("ONBV2-C02: Me list mirrors onboarding (Off/Include/Favourite) at Best 80; Partner and Family lists exist when on", () => {
  const E = loadEngine();
  const [g0, g1, g2] = E.ONE_AGENT_SETUP_STYLES;
  const d = draftFor(E, {favs: [g0], off: [g2], partner: "yes", children: "yes"});
  const me = moodOf(d, "me");
  assert.equal(me.show, "80", "How many = Best 80");
  assert.ok(me.styles.includes(g0) && me.styles.includes(g1), "Included and Favourite genres are on Me");
  assert.ok(!me.styles.includes(g2), "a genre Off in onboarding is Off on Me");
  assert.equal(JSON.stringify(me.favs), JSON.stringify([g0]), "only the onboarding Favourite is a Favourite");
  const partner = moodOf(d, "date"), family = moodOf(d, "family");
  assert.equal(partner.name, "Partner");
  assert.ok(partner.styles.length > 0, "Partner carries the genres the removed screen preselected");
  assert.equal(family.name, "Family");
  assert.ok(family.styles.length > 0, "Family carries the genres the removed screen preselected");
  const none = draftFor(E, {});
  assert.equal(moodOf(none, "date"), undefined, "no Partner list when partner is off");
  assert.equal(moodOf(none, "family"), undefined, "no Family list when kids are off");
});

test("ONBV2-C04 (CAS-2074): Cinema releases starts every genre Include; only onboarding Favourites are Favourite and carry alerts", () => {
  const E = loadEngine();
  const [g0, g1, g2] = E.ONE_AGENT_SETUP_STYLES;
  const d = draftFor(E, {favs: [g0], off: [g2]});
  const r = moodOf(d, "releases"), c = {styles: d.styles};
  E.ONE_AGENT_SETUP_STYLES.forEach(g => {
    assert.equal(E.oamMoodGenreState(r, c, g), g === g0 ? "fav" : "incl", g);
    assert.equal(Object.values(d.styles[g].al).some(Boolean), g === g0, g + " alerts only when Favourite");
    if(g !== g0) assert.equal(d.styles[g].bar, E.oneBarForTopPct(g, 100), g + " bar is every scored film");
  });
  const none = draftFor(E, {});
  assert.equal(Object.values(none.styles).some(s => s.fav || Object.values(s.al).some(Boolean)), false, "no onboarding favourites: none Favourite, no alerts");
  const me = moodOf(d, "me");
  assert.equal(JSON.stringify(me.favs), JSON.stringify([g0]), "Me still mirrors onboarding exactly");
  assert.ok(!me.styles.includes(g2), "a genre Off in onboarding is still Off on Me");
});

test("ONBV2-C03: existing accounts migrate - default Latest and Best becomes Cinema releases, a renamed list keeps its name (CAS-1708 C)", () => {
  const E = loadEngine();
  const me = {v2:true, id:"me", name:"Me", show:"80", years:3, cinemaOnly:false};
  const dflt = {v2:true, id:"releases", name:"Latest and Best", releasesV:4, years:2, cinemaOnly:false};
  const renamed = {v2:true, id:"releases", name:"My cinema picks", releasesV:4, years:2, cinemaOnly:false};
  const a = E.oamMigrateReleasesV5([me, dflt]);
  assert.equal(a[1].name, "Cinema releases");
  assert.equal(a[1].cinemaOnly, true, "only-cinema-releases setting on");
  assert.equal(a[1].releasesV, 5);
  assert.equal(a[1].years, 2, "How far back untouched");
  assert.deepEqual(a[0], me, "Me list untouched");
  const b = E.oamMigrateReleasesV5([renamed]);
  assert.equal(b[0].name, "My cinema picks", "a renamed list keeps its name");
  assert.equal(b[0].cinemaOnly, true);
  assert.equal(b[0].years, 2);
  const c = E.oamMigrateReleasesV5(b);
  assert.deepEqual(c, b, "a record already at 5 is left alone");
});

test("CAS-2077 AC1/AC3: new Cinema releases is stored sorted by Release date; Me's sort is unchanged", () => {
  const E = loadEngine();
  const d = draftFor(E, {favs: [E.ONE_AGENT_SETUP_STYLES[0]]});
  const r = moodOf(d, "releases"), me = moodOf(d, "me");
  assert.equal(r.sort, "release", "stored sort = release date");
  assert.equal(r.sortChosen, true, "the list's own Sort setting is honoured");
  assert.equal(E.moodSort(r), "release");
  assert.notEqual(me.sort, "release", "Me keeps its sort");
  assert.ok(!me.sortChosen);
});

test("CAS-2079: Young kids chosen gives Cinema releases all five ratings; otherwise M, MA 15+, R 18+; Family unchanged", () => {
  const E = loadEngine();
  const g0 = E.ONE_AGENT_SETUP_STYLES[0];
  const kids = draftFor(E, {favs: [g0], children: "yes"});
  assert.equal(JSON.stringify(moodOf(kids, "releases").ages), JSON.stringify(["G", "PG", "M", "MA 15+", "R 18+"]));
  assert.equal(JSON.stringify(moodOf(kids, "family").ages), JSON.stringify(["G", "PG", "M"]), "Family unchanged");
  assert.equal(JSON.stringify(moodOf(kids, "me").ages), JSON.stringify(["M", "MA 15+", "R 18+"]), "Me unchanged");
  const none = draftFor(E, {favs: [g0]});
  assert.equal(JSON.stringify(moodOf(none, "releases").ages), JSON.stringify(["M", "MA 15+", "R 18+"]));
  assert.equal(moodOf(none, "family"), undefined);
});
