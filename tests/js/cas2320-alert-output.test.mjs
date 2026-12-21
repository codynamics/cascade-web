// CAS-2320: the real-site alert cases decide Blocked / Pass / Fail from what the scheduled staging alerts left behind.
import test from "node:test";
import assert from "node:assert/strict";
import { decideAlertOutput, eligibleRows, isCountedAccount, workflowOnMain, MAX_ROW_AGE_MS } from "../e2e-deployed/alert-output.mjs";

const NOW = Date.parse("2026-12-22T00:00:00Z");
const ago = ms => new Date(NOW - ms).toISOString();
const DAY = 24 * 3600_000;

test("never run (workflow not on main): Blocked with that reason, for all three kinds, even with rows present", () => {
  for (const kind of ["inapp", "email", "push"]) {
    const d = decideAlertOutput(kind, { onMain: false, rows: [], now: NOW });
    assert.equal(d.state, "blocked");
    assert.match(d.reason, /^BLOCKED:.*never run.*alerts-staging\.yml is not on main/);
    const withRows = decideAlertOutput(kind, { onMain: false, rows: [{ user_id: "u", found_at: ago(1), emailed_at: ago(1), pushed_at: ago(1) }], now: NOW });
    assert.equal(withRows.state, "blocked", "rows written by hand before the first run are not scheduled output");
  }
});

test("main could not be read: Blocked, never a guess", () => {
  assert.equal(decideAlertOutput("inapp", { onMain: null, now: NOW }).state, "blocked");
});

test("ran with output in the window: Pass", () => {
  const rows = [{ user_id: "u", found_at: ago(2 * DAY), emailed_at: ago(DAY), pushed_at: ago(3 * DAY) }];
  for (const kind of ["inapp", "email", "push"]) assert.equal(decideAlertOutput(kind, { onMain: true, rows, devices: new Set(["u"]), now: NOW }).state, "pass");
});

test("ran with no output: Fail, and 0 rows alone after the release is a Fail, not Blocked", () => {
  for (const kind of ["inapp", "email", "push"]) {
    const d = decideAlertOutput(kind, { onMain: true, rows: [], now: NOW });
    assert.equal(d.state, "fail");
    assert.match(d.reason, /last 7 days/);
  }
});

test("output older than the 7 day window is a Fail", () => {
  const rows = [{ user_id: "u", found_at: ago(MAX_ROW_AGE_MS + DAY), emailed_at: null, pushed_at: null }];
  assert.equal(decideAlertOutput("inapp", { onMain: true, rows, now: NOW }).state, "fail");
});

test("a row found but not stamped for this channel does not pass that channel", () => {
  const rows = [{ user_id: "u", found_at: ago(DAY), emailed_at: null, pushed_at: null }];
  assert.equal(decideAlertOutput("inapp", { onMain: true, rows, now: NOW }).state, "pass");
  assert.equal(decideAlertOutput("email", { onMain: true, rows, now: NOW }).state, "fail");
});

test("push Fail names a missing registered device when alerts exist but no account has one", () => {
  const rows = [{ user_id: "u", found_at: ago(DAY), emailed_at: null, pushed_at: null }];
  assert.match(decideAlertOutput("push", { onMain: true, rows, devices: new Set(), now: NOW }).reason, /none of their accounts has a registered device/);
  assert.doesNotMatch(decideAlertOutput("push", { onMain: true, rows, devices: new Set(["u"]), now: NOW }).reason, /none of their accounts has a registered device/);
});

test("simulator accounts (lee+qa-*), lee+c1 and non lee+ accounts are never counted", () => {
  assert.equal(isCountedAccount("lee+qa-a@codynamics.com.au"), false);
  assert.equal(isCountedAccount("lee+c1@codynamics.com.au"), false);
  assert.equal(isCountedAccount("someone@example.com"), false);
  assert.equal(isCountedAccount("lee+cqa-areas-x@codynamics.com.au"), true);
  const rows = [{ user_id: "sim" }, { user_id: "real" }, { user_id: "off" }];
  const emails = { sim: "lee+qa-a@codynamics.com.au", real: "lee+demo@codynamics.com.au", off: "lee+demo2@codynamics.com.au" };
  const prefs = { sim: { in_app: true }, real: { in_app: true, email_on: true }, off: { in_app: false, email_on: false } };
  assert.deepEqual(eligibleRows("inapp", rows, emails, prefs).map(r => r.user_id), ["real"]);
  assert.deepEqual(eligibleRows("email", rows, emails, prefs).map(r => r.user_id), ["real"]);
});

test("workflowOnMain: true when the file is there, false when git says no, null when main cannot be fetched", () => {
  const ok = () => "";
  const no = args => { if (args[0] === "cat-file") throw new Error("missing"); return ""; };
  const noFetch = args => { if (args[0] === "fetch") throw new Error("offline"); return ""; };
  assert.equal(workflowOnMain((c, a) => ok(a)), true);
  assert.equal(workflowOnMain((c, a) => no(a)), false);
  assert.equal(workflowOnMain((c, a) => noFetch(a)), null);
});
