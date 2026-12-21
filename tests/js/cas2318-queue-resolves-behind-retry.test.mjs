// CAS-2318: flushAgentFilmPushes awaits acctOp()'s promise, and agentFilmsReady only flips after it. When the
// head op of the send queue went "retry-later", only the head's promise was resolved; every op queued behind it
// stayed pending until the 3/8/20 s requeue (a 1-in-10 30 s stall in the slow-network reload test). sendQueue
// must settle every queued op's promise on retry-later (and when there is no client/uid), without removing them.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function makeHangingClient(){
  function hangingBuilder(){
    const b = { abortSignal(){ return b; }, match(){ return b; }, then(){ /* never settles */ } };
    return b;
  }
  return { from(){ return { upsert(){ return hangingBuilder(); }, update(){ return hangingBuilder(); }, delete(){ return hangingBuilder(); } }; }, rpc(){ return hangingBuilder(); } };
}
function signIn(E, client, userId = "cas2318-test-user"){
  const auth = E.CascadeAuth;
  auth.enabled = true; auth.client = client; auth.session = { user: { id: userId } };
}
function signOut(E){
  const auth = E.CascadeAuth;
  auth.enabled = false; auth.client = null; auth.session = null;
}
const settled = (p) => Promise.race([p.then(() => true), new Promise(r => setTimeout(() => r(false), 500))]);

test("CAS-2318: ops queued behind a head op that goes retry-later still have their promise resolved", async () => {
  const E = loadEngine();
  signIn(E, makeHangingClient());
  const store = E.CascadeAccountStore;
  const origTimeout = store.SEND_ONCE_TIMEOUT_MS, origDelays = store.ACCT_OP_RETRY_DELAYS, origRequeue = store.ACCT_OP_REQUEUE_DELAYS;
  store.SEND_ONCE_TIMEOUT_MS = 10;
  store.ACCT_OP_RETRY_DELAYS = [0];
  store.ACCT_OP_REQUEUE_DELAYS = [60000];   // the requeue must NOT be what unblocks the later ops
  try{
    const head = store.acctOp({ table:"agent_films", kind:"upsert_many", items:[{ match:{ id:"a" }, fields:{ x:1 } }] });
    const behind1 = store.acctOp({ table:"agent_films", kind:"upsert_many", items:[{ match:{ id:"b" }, fields:{ x:2 } }] });
    const behind2 = store.acctOp({ table:"agent_films", kind:"upsert_many", items:[{ match:{ id:"c" }, fields:{ x:3 } }] });
    assert.equal(await settled(head), true, "head op settles");
    assert.equal(await settled(behind1), true, "an op queued behind a retry-later head must not wait for the requeue");
    assert.equal(await settled(behind2), true, "nor the one behind that");
    assert.equal(store.queue.length, 3, "resolving the promises must not remove or revert any queued op");
  } finally {
    store.SEND_ONCE_TIMEOUT_MS = origTimeout; store.ACCT_OP_RETRY_DELAYS = origDelays; store.ACCT_OP_REQUEUE_DELAYS = origRequeue;
    store.queue.length = 0;
    signOut(E);
  }
});

test("CAS-2318: with no signed-in uid, a queued op's promise is still resolved (op stays queued)", async () => {
  const E = loadEngine();
  const store = E.CascadeAccountStore;
  signOut(E);   // no client, no uid
  try{
    const q = store.acctOp({ table:"agent_films", kind:"upsert_many", items:[{ match:{ id:"b" }, fields:{ x:2 } }] });
    assert.equal(await settled(q), true, "no client/uid: sendQueue must not leave the awaited promise pending");
  } finally {
    store.queue.length = 0;
    signOut(E);
  }
});
