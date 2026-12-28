// CAS-2388: a list's STREAMING ON choice is multi-select (svcMine / svcOthers / svcPicks); old lists (svc / anySvc)
// still read the same way. The member has Netflix and Stan; the fixtures are on Netflix, Hayu and BINGE.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
for (const s of ["Netflix", "Stan", "Hayu", "BINGE"]) if (!E.SUB_SERVICES.includes(s)) E.SUB_SERVICES.push(s);

const film = (id, service, type = "sub") => ({ tmdb_id: 92388000 + id, title: "F" + id, offers: [{ service, type, price: null, format: null }] });
const F = { Netflix: film(1, "Netflix"), Hayu: film(2, "Hayu"), BINGE: film(3, "BINGE") };
const RENTAL = film(4, "Netflix", "rent");

function withMember(fn) {
  const on = E.prefs.on, sub = new Set(E.prefs.sub);
  E.prefs.on = true; E.prefs.sub.clear(); ["Netflix", "Stan"].forEach(s => E.prefs.sub.add(s));
  try { return fn(); } finally { E.prefs.on = on; E.prefs.sub.clear(); sub.forEach(s => E.prefs.sub.add(s)); }
}
// The services half of membership: the list's own rule, then the account switch unless the list skips it.
const passes = (mood, f) => E.oamFilmPassesMoodSvc(f, mood) && (E.oamMoodSkipsMyServices(mood) || (f.offers || []).some(o => E.myService(o)));
const on = mood => Object.entries(F).filter(([, f]) => passes(mood, f)).map(([k]) => k);

test("CAS-2388 AC1: the list rule", () => withMember(() => {
  assert.deepEqual(on({ svcMine: true, svcOthers: false, svcPicks: [] }), ["Netflix"]);
  assert.deepEqual(on({ svcMine: true, svcOthers: false, svcPicks: ["Hayu"] }), ["Netflix", "Hayu"]);
  assert.deepEqual(on({ svcMine: true, svcOthers: true, svcPicks: [] }), ["Netflix", "Hayu", "BINGE"]);
  const hayu = { svcMine: false, svcOthers: false, svcPicks: ["Hayu"] };
  assert.deepEqual(on(hayu), ["Hayu"]);
  assert.equal(passes(hayu, RENTAL), false, "Rental stays empty for a list of named services");
  assert.deepEqual(on({ anySvc: true }), ["Netflix", "Hayu", "BINGE"], "old anySvc");
  assert.deepEqual(on({ svc: "Hayu" }), ["Hayu"], "old svc");
  assert.deepEqual(on({}), ["Netflix"], "old default");
}));

test("CAS-2388: at least one choice is always on", () => withMember(() => {
  assert.equal(JSON.stringify(E.oamSvcRule({ svcMine: false, svcOthers: false, svcPicks: [] })), JSON.stringify({ mine: true, others: false, picks: [] }));
}));

test("CAS-2388 AC3: saved fields keep svc / anySvc for older app versions", () => withMember(() => {
  const d = (mine, others, picks) => E.oamSvcFieldsFromDraft({ svcMine: mine, svcOthers: others, svcPicks: new Set(picks) });
  assert.equal(JSON.stringify(d(true, false, ["Hayu"])), JSON.stringify({ svcMine: true, svcOthers: false, svcPicks: ["Hayu"], svc: null, anySvc: false }));
  assert.equal(d(true, true, []).anySvc, true);
  assert.equal(d(false, false, ["Hayu"]).svc, "Hayu");
  assert.equal(d(false, false, ["Hayu", "BINGE"]).svc, null);
}));

test("CAS-2388: collapsed summary", () => withMember(() => {
  const t = (mine, others, picks) => E.oamSvcSummary({ svcMine: mine, svcOthers: others, svcPicks: new Set(picks) }).text;
  assert.equal(t(true, false, []), "My services");
  assert.equal(t(true, true, []), "Every service");
  assert.equal(t(true, false, ["Hayu"]), "My services + Hayu");
  assert.match(t(false, false, ["Netflix", "Stan", "Hayu"]), /^[^+]+, [^+]+ \+ [^+]+$/);
  assert.match(t(false, false, ["Netflix", "Stan", "Hayu", "BINGE"]), /\+1 more$/);
}));
