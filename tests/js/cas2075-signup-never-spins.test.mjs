// CAS-2075: after the sign-up code verifies, membCompleteNewMembership() must never leave the Membership screen on
// "Setting up your account…" forever. Root cause: it awaited the whole account fan-out, whose agent_films flush is
// serial and grew with CAS-2074 (a new agent admits every scored film); and the complete_membership RPC had no bound.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function setup(rpc){
  const E = loadEngine();
  E.setMembWaits(80, 80);
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { rpc };
  E.CascadeAuth.session = { user: { id: "u" } };
  E.CascadeAuth.status = "signed-in"; E.CascadeAuth.user = { id: "u", email: "a@example.com" };
  return E;
}

test("AC2: a slow account fan-out after a created account does not hold the screen — resolves 'created'", async () => {
  const E = setup(() => Promise.resolve({ data: "created", error: null }));
  E.CascadePersistence.fireAccountFanout = () => new Promise(() => {});   // never settles
  const t0 = Date.now();
  const outcome = await E.membCompleteNewMembership();
  assert.equal(outcome, "created");
  assert.ok(Date.now() - t0 < 2000, "returned after the bounded wait, not after the fan-out");
});

test("AC2: a complete_membership call that never answers ends in an error (retry), not a spinner", async () => {
  const E = setup(() => new Promise(() => {}));
  const outcome = await E.membCompleteNewMembership();
  assert.equal(outcome, "error");
  assert.equal(E.onbMembershipInFlight, false);
});
