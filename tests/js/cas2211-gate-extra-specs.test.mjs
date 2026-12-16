// CAS-2211: which browser-test files the push gate adds to its run.
import test from "node:test";
import assert from "node:assert/strict";
import { selectExtraSpecs, listedSpecs, pickBase } from "../../scripts/gate-extra-specs.mjs";

const listed = listedSpecs("node scripts/test-e2e.mjs tests/e2e/smoke.spec.mjs tests/e2e/CAS-2020.spec.mjs");

test("CAS-2211: listedSpecs reads the paths from the test:e2e script", () => {
  assert.deepEqual(listed, ["tests/e2e/smoke.spec.mjs", "tests/e2e/CAS-2020.spec.mjs"]);
});

test("CAS-2211: an added spec outside the list is selected", () => {
  assert.deepEqual(selectExtraSpecs("A\ttests/e2e/CAS-2208-snapshot-strip.spec.mjs\n", listed), ["tests/e2e/CAS-2208-snapshot-strip.spec.mjs"]);
});

test("CAS-2211: a changed spec outside the list is selected; a renamed one by its new name", () => {
  const out = selectExtraSpecs("M\ttests/e2e/CAS-1.spec.mjs\nR090\ttests/e2e/old.spec.mjs\ttests/e2e/new.spec.mjs\n", listed);
  assert.deepEqual(out, ["tests/e2e/CAS-1.spec.mjs", "tests/e2e/new.spec.mjs"]);
});

test("CAS-2211: a deleted spec is not selected", () => {
  assert.deepEqual(selectExtraSpecs("D\ttests/e2e/gone.spec.mjs\n", listed), []);
});

test("CAS-2211: a spec already in the list is not selected again; non-spec files are ignored", () => {
  const out = selectExtraSpecs("M\ttests/e2e/smoke.spec.mjs\nA\ttests/e2e/helpers.mjs\nA\ttests/e2e/sub/x.spec.mjs\n", listed);
  assert.deepEqual(out, []);
});

test("CAS-2211: no changes selects nothing", () => {
  assert.deepEqual(selectExtraSpecs("", listed), []);
});

test("CAS-2211: a previous red run is covered because the base is the last GREEN ancestor, skipping head and non-ancestors", () => {
  const anc = new Set(["green1"]);
  assert.equal(pickBase(["head", "orphan", "green1", "green0"], "head", (s) => anc.has(s)), "green1");
  // the spec added in a red commit between green1 and head shows up in the green1..head diff
  assert.deepEqual(selectExtraSpecs("A\ttests/e2e/from-red-run.spec.mjs\n", listed), ["tests/e2e/from-red-run.spec.mjs"]);
});

test("CAS-2211: no green ancestor found returns null so the caller falls back loudly", () => {
  assert.equal(pickBase([], "head", () => true), null);
  assert.equal(pickBase(["x"], "head", () => false), null);
});
