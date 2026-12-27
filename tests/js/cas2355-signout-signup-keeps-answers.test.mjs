// CAS-2355: another account signs out in this page, then a new person signs up in the SAME page. The answers given before
// sign-in must survive, and Continue must never dead-end on a cleared answers object (TypeError reading 'age' in oafBlocked).
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function signedInEngine(rpc){
  const E = loadEngine();
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { rpc };
  E.CascadeAuth.session = { user: { id: "b" } };
  E.CascadeAuth.status = "signed-in"; E.CascadeAuth.user = { id: "b", email: "b@example.com" };
  return E;
}
const answers = () => ({ where: new Set(["cinema","rent","stream"]), favs: {}, age: "18plus", partner: "no", children: "no",
  together: {}, togetherInit: false, family: {}, familyInit: false, name: "", topSvc: null, person: "" });

test("AC: Continue with cleared answers does not throw and restarts the flow instead of dead-ending", () => {
  const E = signedInEngine(() => Promise.resolve({ data: "created", error: null }));
  E.oafOpen({ mode: "new" });
  assert.ok(E.oafIsOpen());
  E.setOafState(null);                       // what membStartWork / a discarded draft left under the open screen
  assert.equal(E.oafBlocked(), false, "no answers object -> not blocked, and no throw");
  assert.doesNotThrow(() => E.oafGoContinue());
  assert.ok(E.oafState, "the flow is running again with an answers object");
  assert.doesNotThrow(() => E.oafGoContinue());   // welcome -> who
});

test("AC: another account signed out, then a new sign-up: answers and the held draft survive complete_membership", async () => {
  let sent = null;
  const E = signedInEngine((fn, args) => { sent = args; return Promise.resolve({ data: "created", error: null }); });
  E.CascadePersistence.signOutReset();       // account A signs out in this page
  E.setMembWaits(50, 500);
  E.setOnbMembershipInFlight(true);          // B's code was confirmed; the sign-up is in flight
  E.oafOpen({ mode: "new" });
  Object.assign(E.oafState, answers());
  const built = E.oneAgentBuildDraft();
  E.oneAgentCommit(built);
  E.setOafPendingDraft(built);
  E.CascadePersistence.fireAccountFanout = () => Promise.resolve();
  const outcome = await E.membCompleteNewMembership();
  assert.equal(outcome, "created");
  assert.equal(sent.p.agents.length, 1, "the answers reached the server as the agent");
  assert.equal(E.oafState.age, "18plus", "the answers are still held");
  assert.ok(E.oafPendingDraft, "the draft is still held for membStartWork");
});
