// CAS-2392: Lists tutorial step 8 (the STREAMING ON step) must describe the multi-select picker (CAS-2388).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
const i = src.indexOf('before(){ tutListSheet(["svc"]); }');
const step = src.slice(src.lastIndexOf("{html:", i), i);

test("CAS-2392: Lists tutorial step 8 names multi-select, All my services and services you don't have", () => {
  assert.ok(i > 0 && step.includes("TUT_P("), "step 8 found");
  assert.match(step, /one or more services/);
  assert.match(step, /<b>All my services<\/b>/);
  assert.match(step, /services you don't have/);
});

test("CAS-2392: step 8 still rings both service groups and the sheet still has the All my services button", () => {
  const after = src.slice(i, i + 200);
  assert.ok(after.includes("#oamSvcSec .chips:not(.oamothersvcs)") && after.includes("#oamSvcSec .oamothersvcs"));
  assert.ok(src.includes('"oamminesvcs","All my services"'), "button label matches the bold name in the copy");
});
