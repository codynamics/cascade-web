// CAS-2156: after sign-up the Watch list must not wait for the agent_films upload. agentFilmsReady (which waits for
// the whole upload) no longer gates the loading placeholder; fanoutListReady (list reads in, derivations run) does.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("CAS-2156: accountFanoutSettled() is true once the list is ready, even while the agent_films upload is still running", () => {
  const E = loadEngine();
  const CP = E.CascadePersistence;
  E.CascadeAuth.enabled = true; E.CascadeAuth.client = {}; E.CascadeAuth.session = { user: { id: "u-2156" } };
  const settled = () => E.window.accountFanoutSettled();
  try{
    CP.filmWatchReady = true; CP.userPrefsReady = true;
    CP.agentFilmsReady = false;                       // fan-out start: list not ready, upload not done
    assert.equal(settled(), false, "list not ready yet: the loading placeholder shows");
    CP.fanoutListReady = true;                        // list reads in + derivations run; upload still in flight
    assert.equal(CP.agentFilmsReady, false, "sanity: the upload has not finished");
    assert.equal(settled(), true, "the list paints without waiting for the agent_films upload");
    CP.agentFilmsReady = true;
    assert.equal(settled(), true);
  } finally {
    CP.agentFilmsReady = true;
    E.CascadeAuth.enabled = false; E.CascadeAuth.client = null; E.CascadeAuth.session = null;
  }
});
