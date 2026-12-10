// CAS-2081: between a new member's sign-in code being confirmed and complete_membership() returning, NO account row may be
// written (any notify_prefs/user_prefs row makes it answer 'account_exists' and discard the guest's onboarding draft).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function setup(){
  const E = loadEngine();
  const sent = [];
  const chain = (table) => new Proxy(function(){}, {
    get(t, k){ if(k === "then") return (res) => res({ data: null, error: null, status: 201 }); return chain(table); },
    apply(){ return chain(table); },
  });
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { from(t){ sent.push(t); return chain(t); }, rpc: async () => ({ data: null, error: null }) };
  E.CascadeAuth.session = { user: { id: "u" } };
  E.CascadeAuth.status = "signed-in"; E.CascadeAuth.user = { id: "u", email: "a@example.com" };
  return { E, sent };
}

test("a queued account write is held while the membership is in flight, and sent once it clears", async () => {
  const { E, sent } = setup();
  E.setOnbMembershipInFlight(true);
  await E.CascadeAccountStore.acctOp({ table: "notify_prefs", kind: "upsert", match: { user_id: "u" },
    fields: { in_app: true, email_on: true, email_address: "a@example.com" }, onConflict: "user_id", ignoreDuplicates: true });
  await E.CascadeAccountStore.sendQueue();
  assert.deepEqual(sent, [], "nothing reached the server while complete_membership() is still owed");
  assert.equal(E.CascadeAccountStore.queue.length, 1, "the write stays queued, not dropped");
  E.setOnbMembershipInFlight(false);
  await E.CascadeAccountStore.sendQueue();
  assert.ok(sent.includes("notify_prefs"), "it is sent once the membership has settled");
});
