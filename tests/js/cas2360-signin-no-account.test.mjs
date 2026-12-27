// CAS-2360: Sign in with an email that has no account. Bench cases: the otp_disabled answer becomes a plain "no account"
// result (never the raw server sentence), and "Sign up instead" opens the sign-up screen with the email filled in.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { loadEngine } from "./engine.mjs";

const tpl = readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");

function continueWithEmailFor(signInWithOtp) {
  const a = tpl.indexOf("api.continueWithEmail = async");
  const b = tpl.indexOf("// CAS-1056: confirms the code continueWithEmail requested");
  assert.ok(a > 0 && b > a, "continueWithEmail source found");
  const health = [];
  const ctx = {
    api: {}, performance: { now: () => 0 }, console: { log() {} },
    isReviewEmail: () => false, authFailedPayload: (e) => ({ e }), logClientHealthEvent: (n) => health.push(n),
    supa: { auth: { signInWithOtp } },
  };
  vm.runInNewContext(tpl.slice(a, b), ctx);
  return { fn: ctx.api.continueWithEmail, health };
}

test("otp_disabled becomes noAccount with no failure event", async () => {
  const { fn, health } = continueWithEmailFor(async () => ({ error: { code: "otp_disabled", status: 422, message: "Signups not allowed for otp" } }));
  const r = await fn("nobody@example.com", { createUser: false });
  assert.equal(r.ok, false);
  assert.equal(r.noAccount, true);
  assert.deepEqual(health, []);
});

test("the Sign in panel shows its own sentence and button, never the server sentence", () => {
  assert.match(tpl, /There's no Cascade account for this email\. /);
  assert.match(tpl, /id = 'authSignUpInstead'/);
  assert.match(tpl, /if\(result\.noAccount\)\{ showNoAccount\(email\); return; \}/);
  assert.ok(tpl.indexOf("email_has_account', { p_email: email }") < tpl.indexOf("api.continueWithEmail(email, { createUser: false })"), "account check runs before any code is requested");
});

test("signUpInstead opens the sign-up screen with the email filled in", () => {
  const E = loadEngine({});
  const els = {};
  const mk = () => ({ value: "", innerHTML: "", hidden: false, textContent: "", style: {}, classList: { add() {}, remove() {}, contains: () => false },
    addEventListener() {}, focus() {}, setAttribute() {}, removeAttribute() {}, getBoundingClientRect: () => ({ top: 0, bottom: 0 }), querySelector: () => null });
  E.window.document.getElementById = (id) => (els[id] ||= mk());
  E.CascadeAuth.enabled = true; E.CascadeAuth.status = "signed-out"; E.CascadeAuth.user = null;
  E.window.signUpInstead("new.person@example.com");
  assert.equal(els.membEmail.value, "new.person@example.com");
  assert.match(els.membBody.innerHTML, /id="membEmail"/);
});
