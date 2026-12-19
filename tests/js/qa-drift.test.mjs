// CAS-1556: proves each rule of tests/lint/qa-drift.mjs fires, and that the real repo passes.
import test from "node:test";
import assert from "node:assert/strict";
import { runChecks, loadInputs, parseCases, selectorTokens, tourSels, digestKinds } from "../lint/qa-drift.mjs";

const real = () => loadInputs();
const codes = v => v.map(x => x.match(/^\[(QA-DRIFT:[A-Z-]+)\]/)[1]);

test("the committed repo has no drift", () => {
  assert.deepEqual(runChecks(real()), []);
});

test("R1: a case naming a removed element id fails", () => {
  const inp = real();
  inp.app = inp.app.split('id="moviesBtn"').join('id="renamedBtn"');
  const v = runChecks(inp);
  assert.ok(v.some(x => x.includes("QA-DRIFT:REF") && x.includes("#moviesBtn")), v.join("\n"));
});

test("R1: a case naming a removed function, or a missing file, fails", () => {
  const inp = real();
  inp.cases.push({ _file: "x.yaml", id: "X-1", part: "A", title: "t", how: "unit", expect: ["e"],
    refs: ["notARealFunction()", "tests/e2e/does-not-exist.spec.mjs"] });
  const v = runChecks(inp);
  assert.ok(v.some(x => x.includes("notARealFunction()")));
  assert.ok(v.some(x => x.includes("does-not-exist.spec.mjs")));
});

test("R2: a tour step whose selector target is missing fails", () => {
  const inp = real();
  inp.app = inp.app.replace('sel:["#moodAddBtn"]', 'sel:["#noSuchTourTarget"]');
  const v = runChecks(inp);
  assert.ok(v.some(x => x.includes("QA-DRIFT:TOUR-SEL") && x.includes("noSuchTourTarget")), v.join("\n"));
  const inp2 = real();
  inp2.app = inp2.app.replace('sel:[".stgroups"]', 'sel:[".no-such-class"]');
  assert.ok(runChecks(inp2).some(x => x.includes("QA-DRIFT:TOUR-SEL") && x.includes("no-such-class")));
});

test("R2 (CAS-2178): a tour selector class that only a CSS rule still names fails", () => {
  const inp = real();
  inp.app = inp.app.replace('sel:[".stgroups"]', 'sel:[".cssOnlyTourTarget"]').replace("</style>", ".cssOnlyTourTarget{color:red}</style>");
  const v = runChecks(inp);
  assert.ok(v.some(x => x.includes("QA-DRIFT:TOUR-SEL") && x.includes("cssOnlyTourTarget")), v.join("\n"));
});

test("R3: a new moment, tour key, digest kind or screen with no case fails", () => {
  const inp = real();
  inp.transitionsPy = inp.transitionsPy.replace('"new_to_agent")', '"new_to_agent", "brand_new_moment")');
  assert.ok(runChecks(inp).some(x => x.includes("UNCOVERED") && x.includes("brand_new_moment")));

  const t = real();
  t.app = t.app.replace("const TOURS = {", "const TOURS = {\n  freshtour:{ title:\"New\", steps:[] },");
  assert.ok(runChecks(t).some(x => x.includes("UNCOVERED") && x.includes("freshtour")));

  const d = real();
  d.monitorSources = [...d.monitorSources, 'def f():\n    render_digest(hits, kind="weekly_alert" if x else "daily_alert", batch_id=1)\n'];
  assert.ok(runChecks(d).some(x => x.includes("UNCOVERED") && x.includes("weekly_alert")));

  const s = real();
  s.app += '\n<div class="uscreen" id="shinyNewScreen"></div>';
  assert.ok(runChecks(s).some(x => x.includes("UNCOVERED") && x.includes("#shinyNewScreen")));
});

test("R4: an e2e spec file named by no case fails", () => {
  const inp = real();
  inp.e2eFiles = [...inp.e2eFiles, "brand-new.spec.mjs"];
  const v = runChecks(inp);
  assert.deepEqual(codes(v), ["QA-DRIFT:UNLISTED"]);
  assert.match(v[0], /brand-new\.spec\.mjs/);
});

test("case structure: missing fields and duplicate ids fail", () => {
  const inp = real();
  inp.cases.push({ _file: "x.yaml", id: "WATCH-001", part: "A", title: "dup", how: "unit", expect: ["e"], refs: [] });
  inp.cases.push({ _file: "x.yaml", id: "X-2", part: "A", title: "no how", expect: [], refs: [] });
  const v = runChecks(inp);
  assert.ok(v.some(x => x.includes("duplicate id")));
  assert.ok(v.some(x => x.includes("missing how")));
  assert.ok(v.some(x => x.includes("expect must list")));
});

test("helpers: selector tokens, tour sel extraction and digest kinds", () => {
  assert.deepEqual(selectorTokens('#navMenu .navitem[onclick*="invites"]'),
    [{ kind: "id", name: "navMenu" }, { kind: "class", name: "navitem" }]);
  assert.ok(tourSels(real().app).includes('.moodrow .moodchip[data-mood="releases"]'));
  assert.deepEqual(digestKinds(['def render_digest(a, kind: str = "daily_alert"):\n  pass\nrender_digest(h, kind="x_alert" if any(m == "catchup" for m in q) else "y_alert", z=1)']).sort(),
    ["daily_alert", "x_alert", "y_alert"]);
});

test("the YAML subset parses scalars, quoted strings and lists", () => {
  const c = parseCases('# c\n- id: A-1\n  part: A\n  title: "q: #x"\n  expect:\n    - one\n    - two\n  refs:\n    - "#id"\n', "t.yaml");
  assert.deepEqual(c, [{ _file: "t.yaml", id: "A-1", part: "A", title: "q: #x", expect: ["one", "two"], refs: ["#id"] }]);
  assert.throws(() => parseCases("garbage line", "t.yaml"));
});

test("R6 (CAS-1588): a case with no area, an unknown area, or an uncovered kind fails; a stale known gap fails", () => {
  const inp = real();
  inp.cases.push({ _file: "x.yaml", id: "X-2", part: "A", title: "t", how: "unit", expect: ["e"], refs: [] });
  inp.cases.push({ _file: "x.yaml", id: "X-3", part: "A", title: "t", how: "unit", expect: ["e"], area: ["no-such-area"], refs: [] });
  const v = runChecks(inp).filter(x => x.includes("QA-DRIFT:AREA"));
  assert.ok(v.some(x => x.includes("X-2") && x.includes("missing area")), v.join("\n"));
  assert.ok(v.some(x => x.includes("X-3") && x.includes("no-such-area")), v.join("\n"));
  const gap = real();
  gap.knownGaps = {};
  assert.ok(runChecks(gap).some(x => x.includes('area "ad-members"') && x.includes("no case covers it")));
  const stale = real();
  stale.knownGaps = { ...stale.knownGaps, signup: ["bench"] };
  assert.ok(runChecks(stale).some(x => x.includes('area "signup"') && x.includes("now covers it")));
});

test("R7 (CAS-1742): a Help article naming a removed control, or declaring no refs, fails", () => {
  const inp = real();
  inp.app = inp.app.split('id="wwScreen"').join('id="renamedWw"');
  const v = runChecks(inp).filter(x => x.includes("QA-DRIFT:HELP"));
  assert.ok(v.some(x => x.includes("the-cascade") && x.includes("#wwScreen")), v.join("\n"));
  const inp2 = real();
  inp2.app = inp2.app.replace('{slug:"the-score", title:"The score", refs:[],', '{slug:"the-score", title:"The score",');
  assert.ok(runChecks(inp2).some(x => x.includes("QA-DRIFT:HELP") && x.includes("the-score") && x.includes("no refs")));
});

test("R8 (CAS-2307): a case with no kind, a bad kind, a bad status or an unknown area fails; the repo passes", () => {
  const base = { _file: "x.yaml", part: "A", title: "t", how: "manual", expect: ["e"], area: ["signup"] };
  const run = extra => { const inp = real(); inp.cases.push({ ...base, ...extra }); return runChecks(inp); };
  const noKind = run({ id: "K-1" });
  assert.ok(noKind.some(x => x.includes("QA-DRIFT:KIND") && x.includes("K-1") && x.includes('"kind"')), noKind.join("\n"));
  const badKind = run({ id: "K-2", kind: "weird" });
  assert.ok(badKind.some(x => x.includes("QA-DRIFT:KIND") && x.includes("K-2") && x.includes("weird")), badKind.join("\n"));
  const badStatus = run({ id: "K-3", kind: "real", status: "done" });
  assert.ok(badStatus.some(x => x.includes("QA-DRIFT:STATUS") && x.includes("K-3") && x.includes('"status"')), badStatus.join("\n"));
  const badArea = run({ id: "K-4", kind: "real", area: ["no-such-area"] });
  assert.ok(badArea.some(x => x.includes("QA-DRIFT:AREA") && x.includes("K-4") && x.includes("no-such-area")), badArea.join("\n"));
  for (const st of ["written", "planned", "retired"]) assert.ok(!run({ id: "K-5", kind: "real", status: st }).some(x => x.includes("K-5")));
  assert.deepEqual(runChecks(real()), []);
});
