// CAS-2076: guest onboarding -> sign-up -> code accepted must never restart onboarding or lose the guest's answers.
// Cause found: a return-to-tab reconcile (reconcileCascadesOnReturn) replaced the in-memory draft with the still-empty
// account while complete_membership() was pending, so the RPC saved no agent and afterSignIn() saw an "empty account".
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function setup(rpc){
  const E = loadEngine();
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { rpc };
  E.CascadeAuth.session = { user: { id: "u" } };
  E.CascadeAuth.status = "signed-in"; E.CascadeAuth.user = { id: "u", email: "a@example.com" };
  return E;
}

test("AC3: roster emptied mid-signup (and a slow fan-out) -> the guest's agent is still pushed, onboarding not restarted", async () => {
  let sent = null;
  const E = setup((fn, args) => { sent = args; return Promise.resolve({ data: "created", error: null }); });
  E.setMembWaits(50, 500);
  E.setOnbMembershipInFlight(true);
  E.setOafState({ where: new Set(["cinema","rent","stream"]), favs: {}, age: "18plus", partner: "no", children: "no",
    together: {}, togetherInit: false, family: {}, familyInit: false, name: "", topSvc: null, person: "" });
  const built = E.oneAgentBuildDraft();
  E.oneAgentCommit(built);
  E.setOafPendingDraft(built);
  assert.equal(E.cascades.length, 1);
  E.cascades.length = 0;                                   // the return-to-tab pull replaced it with the empty account
  E.CascadePersistence.fireAccountFanout = () => new Promise(() => {});   // slow flush
  const outcome = await E.membCompleteNewMembership();
  assert.equal(outcome, "created");
  assert.equal(sent.p.agents.length, 1, "the guest's agent was pushed");
  assert.ok(E.oafPendingDraft, "the draft is still held for membStartWork");
});

test("AC3/AC5: arrival at an empty account with a guest draft pending does not start onboarding; without one it does", () => {
  const E = setup(() => Promise.resolve({ data: "created", error: null }));
  E.cascades.length = 0;
  E.setOafPendingDraft({ styles: {}, moods: [], name: "" });
  E.afterSignIn();
  assert.equal(E.flowOn, false, "no onboarding while the guest's draft is waiting to be saved");
  E.setOafPendingDraft(null);
  E.setOnbMembershipInFlight(false);
  E.afterSignIn();
  assert.ok(E.flowOn || E.oafIsOpen(), "a genuinely empty account still reaches onboarding");
});
