// CAS-2080: a new web member with no held code reaches the invite-only screen; applying a promo code THERE must finish the
// interrupted sign-up (complete_membership saves the guest's draft) instead of just closing the screen on an empty account.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("promo applied on the invite-only screen runs the held sign-up continuation exactly once", async () => {
  const E = loadEngine();
  const calls = [];
  let member = false;
  const a = E.CascadeAuth;
  a.enabled = true; a.status = "signed-in"; a.user = { id: "u", email: "a@example.com" };
  a.client = {
    from() { return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: member ? { status: "active", expires_at: null, is_trial: false, source: "promo" } : null, error: null }) }) }) }; },
    rpc: async (name) => { calls.push(name); if (name === "redeem_promo_code") { member = true; return { data: { ok: true }, error: null }; } return { data: false, error: null }; },
  };
  const els = {};
  const mk = () => ({ value: "", innerHTML: "", hidden: false, textContent: "", style: {}, classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {}, focus() {}, setAttribute() {}, removeAttribute() {}, getBoundingClientRect: () => ({ top: 0, bottom: 0 }) });
  E.window.document.getElementById = (id) => (els[id] ||= (id === "membPromoCode" ? Object.assign(mk(), { value: "cascadefriends" }) : mk()));
  let started = 0;
  await E.membEnsureMember(async () => { started++; });
  assert.equal(started, 0, "no entitlement yet: invite-only screen shown, sign-up not finished");
  await E.membPromoApply();
  assert.equal(started, 1, "redeeming on the invite screen finishes the sign-up (complete_membership runs)");
  await E.membPromoApply();
  assert.equal(started, 1, "the continuation is not run twice");
});
