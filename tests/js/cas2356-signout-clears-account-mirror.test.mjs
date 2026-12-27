// CAS-2356: another account signs out in this page; the next sign-up in the SAME page must not see the signed-out
// account's rows in the in-memory account mirror (acctStore), nor treat the new account as already holding agents.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("AC: sign-out empties the account mirror, so a new sign-up in the same page holds no confirmed agents", () => {
  const E = loadEngine();
  E.CascadeAuth.enabled = true;
  E.CascadeAuth.client = { rpc: () => Promise.resolve({ data: "created", error: null }) };
  E.CascadeAuth.session = { user: { id: "a" } };
  E.CascadeAuth.status = "signed-in"; E.CascadeAuth.user = { id: "a", email: "a@example.com" };
  const store = E.CascadeAccountStore;
  store.acctStore.cascades = [{ id: "agent-of-a" }];
  store.acctStore.user_prefs = [{ user_id: "a" }];
  E.CascadePersistence.signOutReset();
  assert.deepEqual(Object.keys(store.acctStore), [], "the signed-out account's rows are gone");
});
