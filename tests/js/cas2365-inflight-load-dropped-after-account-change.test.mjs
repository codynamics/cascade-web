// CAS-2365: root cause — a read started for account A that resolves after A signed out and B signed up in the SAME
// page (no reload) wrote A's rows into the shared acctStore, where B's loadUserPrefs/loadAccount adopted them
// (and B's own answers were overwritten / the setup restarted). acctLoad now drops a result whose uid changed.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("AC: an acctLoad that resolves after the signed-in account changed is dropped, acctStore stays empty", async () => {
  const E = loadEngine();
  let release;
  const gate = new Promise(r => { release = r; });
  const chain = { select(){ return chain; }, order(){ return chain; }, range(){ return gate; } };
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { from: () => chain, rpc: () => Promise.resolve({ data: null, error: null }) };
  E.CascadeAuth.session = { user: { id: "a" } };
  E.CascadeAuth.status = "signed-in"; E.CascadeAuth.user = { id: "a" };
  const store = E.CascadeAccountStore;
  const p = store.acctLoad([{ table: "user_prefs", pk: "user_id" }]);
  // A signs out, B signs up in the same page while A's read is still in flight.
  E.CascadePersistence.signOutReset();
  E.CascadeAuth.session = { user: { id: "b" } };
  E.CascadeAuth.user = { id: "b" };
  release({ data: [{ user_id: "a", view: { moods: [{ name: "A's mood" }] } }], error: null, count: 1 });
  assert.equal(await p, false, "stale read reports not loaded");
  assert.equal(store.acctStore.user_prefs, undefined, "A's rows never reach B's mirror");
});

test("AC: a read for the still-signed-in account is stored", async () => {
  const E = loadEngine();
  const chain = { select(){ return chain; }, order(){ return chain; }, range(){ return Promise.resolve({ data: [{ user_id: "a" }], error: null, count: 1 }); } };
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { from: () => chain };
  E.CascadeAuth.session = { user: { id: "a" } };
  assert.equal(await E.CascadeAccountStore.acctLoad([{ table: "user_prefs", pk: "user_id" }]), true);
  assert.equal(E.CascadeAccountStore.acctStore.user_prefs.length, 1);
});
