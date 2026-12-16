// CAS-2186: a refused sign-in code request (500 + the provider's daily-allowance message) stops the real-site check at once,
// names the allowance, and is never mistaken for a rate limit or a pass.
import test from "node:test";
import assert from "node:assert/strict";
import { ALLOWANCE_MARK, isAllowanceRefusal, recordOtpCall, waitForCodeBox, assertAllowanceAvailable, codesLine } from "../e2e-deployed/allowance.mjs";

const QUOTA = { code: 500, error_code: "unexpected_failure", msg: "Error sending magic link email: 550 \"You have reached your daily email sending quota.\"" };

test("only a 5xx carrying the allowance message counts", () => {
  assert.equal(isAllowanceRefusal(500, QUOTA.msg), true);
  assert.equal(isAllowanceRefusal(429, "over_email_send_rate_limit"), false);
  assert.equal(isAllowanceRefusal(500, "some other failure"), false);
  assert.equal(isAllowanceRefusal(200, QUOTA.msg), false);
});

test("recordOtpCall counts every request and flags the refusal", () => {
  const calls = [];
  recordOtpCall(calls, 200, {});
  recordOtpCall(calls, 429, { error_code: "over_email_send_rate_limit", msg: "slow down" });
  const hit = recordOtpCall(calls, 500, QUOTA);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(c => c.allowance), [false, false, true]);
  assert.equal(hit.status, 500);
  assert.match(codesLine("x", calls), /: 3$/);
});

test("a faked /otp 500 with the quota message ends the code-box wait within 10 seconds and names the allowance", async () => {
  const calls = [];
  setTimeout(() => recordOtpCall(calls, 500, QUOTA), 150);   // the refused reply arrives while the page waits for a code box that never shows
  const t0 = Date.now();
  await assert.rejects(
    waitForCodeBox(async () => false, calls, { timeoutMs: 60_000, pollMs: 50, timeoutMsg: "SIGNUP: no code box appeared" }),
    e => { assert.ok(e.message.startsWith(ALLOWANCE_MARK), e.message); assert.match(e.message, /daily email sending quota/); return true; });
  assert.ok(Date.now() - t0 < 10_000, "stopped at once, not after the 60s wait");
});

test("a visible code box wins when nothing was refused, and a plain timeout keeps its own message", async () => {
  await waitForCodeBox(async () => true, [], { timeoutMs: 1000 });
  await assert.rejects(waitForCodeBox(async () => false, [], { timeoutMs: 120, pollMs: 20, timeoutMsg: "SIGNUP: no code box appeared" }), /SIGNUP: no code box appeared/);
});

test("the email wait guard throws once a request was refused for the allowance", () => {
  const calls = [];
  assertAllowanceAvailable(calls);
  recordOtpCall(calls, 500, QUOTA);
  assert.throws(() => assertAllowanceAvailable(calls), new RegExp(ALLOWANCE_MARK));
});
