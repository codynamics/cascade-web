// CAS-2390: one canonical key per service (case/alias/channel variants), saved picks match any spelling, no stores in the picker.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("CAS-2390 AC1: svcCanon merges variants", () => {
  const c = E.svcCanon;
  assert.equal(c("BINGE"), c("Binge"));
  assert.equal(c("Binge Amazon Channel"), c("Binge"));
  assert.equal(c("Amazon Prime Video with Ads"), c("Amazon Prime Video"));
  assert.equal(c("BritBox"), c("Britbox"));
  assert.equal(c("AcornTV"), c("Acorn TV"));
});

test("CAS-2390 AC2: season-row offers collapse to Prime and Binge", () => {
  const offers = ["Amazon Prime Video", "Amazon Prime Video with Ads", "BINGE", "Binge Amazon Channel"];
  const names = [...new Set(offers.map(E.svcCanon))].map(E.svcShort);
  assert.deepEqual(names, ["Prime", "Binge"]);
});

test("CAS-2390 AC3: picker has no store chips", () => {
  const had = E.SUB_SERVICES.slice();
  E.SUB_SERVICES.push("Amazon Video", "Netflix");
  try {
    const l = E.oamStreamSvcs();
    assert.ok(!l.includes("Amazon Video"));
    assert.ok(l.includes("Netflix"));
  } finally { E.SUB_SERVICES.length = 0; E.SUB_SERVICES.push(...had); }
});

test("CAS-2390 AC4: a list saved with svcPicks [BINGE] / [Binge] matches an offer Binge", () => {
  if (!E.SUB_SERVICES.includes("BINGE")) E.SUB_SERVICES.push("BINGE");
  for (const pick of ["BINGE", "Binge"]) {
    const r = E.oamSvcRule({ svcMine: false, svcOthers: false, svcPicks: [pick] });
    assert.ok(E.oamSvcAccepts(r, E.svcCanon("Binge")), pick);
  }
});
