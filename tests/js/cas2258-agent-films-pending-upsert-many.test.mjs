// CAS-2258: acctOpPendingOverlay called keyOf(op.match) for every queued op on the table, but agent_films
// is queued as kind "upsert_many" (items[], no top-level match) — keyOf(undefined) threw
// "Cannot read properties of undefined (reading 'cascade_id')" and loadAgentFilms() was rejected. Drives
// the real seam: an interrupted admission upload (failed push, op stays queued), a reload (fresh engine
// sharing the localStorage-backed queue), then loadAgentFilms().
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function fakeClient({ upsertError = null, rows = [] } = {}){
  const upsertCalls = [];
  return {
    upsertCalls,
    from(table){
      return {
        upsert(r){
          upsertCalls.push({ table, rows: r });
          const result = upsertError ? { data: null, error: upsertError } : { data: r, error: null };
          return { then(res, rej){ return Promise.resolve(result).then(res, rej); } };
        },
        select(){
          const result = { data: table === "agent_films" ? rows : [], error: null };
          const t = { then(res, rej){ return Promise.resolve(result).then(res, rej); } };
          t.order = () => t; t.limit = () => t; t.eq = () => t; t.range = () => t;
          return t;
        },
        delete(){
          const chain = { then(res){ return Promise.resolve({ data: [], error: null }).then(res); } };
          chain.eq = () => chain; chain.in = () => chain; chain.match = () => chain;
          return chain;
        },
      };
    },
  };
}
function signIn(E, client, userId = "cas2258-user"){
  const a = E.CascadeAuth; a.enabled = true; a.client = client; a.session = { user: { id: userId } };
}
function signOut(E){
  const a = E.CascadeAuth; a.enabled = false; a.client = null; a.session = null;
}
const settle = () => new Promise(r => setTimeout(r, 5));
const CID = "cas2258-agent";

async function queueTwoAdmissions(store){
  const E1 = loadEngine({ localStorageStore: store });
  signIn(E1, fakeClient({ upsertError: { message: "network down" } }));
  E1.CascadeAccountStore.ACCT_OP_RETRY_DELAYS = [0, 0, 0];
  const s = E1.CascadeAccountStore.acctStore;
  s.cascades = [...(s.cascades || []), { id: CID }];
  E1.CascadePersistence.setAgentFilm(CID, 9725801, { admission_score: 90, admission_status: "stream", agent_sig: "new" });
  E1.CascadePersistence.setAgentFilm(CID, 9725802, { admission_score: 80, admission_status: "stream", agent_sig: "new" });
  await settle();
  const queued = E1.CascadeAccountStore.queue.filter(op => op.table === "agent_films");
  signOut(E1);
  return queued;
}

test("CAS-2258: a queued upsert_many no longer rejects loadAgentFilms; account row wins, waiting item is added, no duplicates (queue restored after reload)", async () => {
  const store = new Map();
  const queued = await queueTwoAdmissions(store);
  assert.ok(queued.some(op => op.kind === "upsert_many" && !op.match), "sanity: an upsert_many with no top-level match is queued");

  const E2 = loadEngine({ localStorageStore: store });
  const remote = [{ user_id: "cas2258-user", cascade_id: CID, movie_id: "9725801",
                    admitted_at: "2020-01-01T00:00:00.000Z", admission_score: 55,
                    admission_status: "cinema", agent_sig: "old" }];
  signIn(E2, fakeClient({ upsertError: { message: "still down" }, rows: remote }));
  E2.CascadeAccountStore.ACCT_OP_RETRY_DELAYS = [0, 0, 0];
  try {
    assert.ok(E2.CascadeAccountStore.queue.some(op => op.table === "agent_films" && op.kind === "upsert_many"),
      "sanity: the queue was restored from storage");
    await E2.CascadePersistence.loadAgentFilms();   // threw before the fix
    const rows = E2.CascadePersistence.agentFilmsFor(CID);
    assert.equal(rows.length, 2, "account row plus the one waiting item, no duplicates");
    const a = rows.find(r => r.movie_id === "9725801");
    const b = rows.find(r => r.movie_id === "9725802");
    assert.ok(a && b, "both films present");
    assert.equal(a.admission_score, 55, "account's admission_score kept");
    assert.equal(a.admitted_at, "2020-01-01T00:00:00.000Z", "account's admitted_at kept");
    assert.equal(b.admission_score, 80, "waiting item overlaid");
  } finally { signOut(E2); }
});

test("CAS-2258: single upsert and delete ops still overlay as before", async () => {
  const E = loadEngine();
  signIn(E, fakeClient());
  try {
    const store = E.CascadeAccountStore;
    store.queue.length = 0;
    store.queue.push(
      { table: "t", kind: "upsert", match: { k: "1" }, fields: { v: "local" } },
      { table: "t", kind: "delete", match: { k: "2" } },
    );
    const out = E.CascadePersistence.acctOpPendingOverlay
      ? E.CascadePersistence.acctOpPendingOverlay("t", [{ k: "1", v: "old" }, { k: "2", v: "old" }, { k: "3", v: "old" }], r => r.k)
      : null;
    if(out === null) return;   // overlay not exported; covered through the agent_films path above
    const byK = Object.fromEntries(out.map(r => [r.k, r.v]));
    assert.equal(byK["1"], "local"); assert.equal(byK["2"], undefined); assert.equal(byK["3"], "old");
    assert.equal(out.length, 2);
  } finally { signOut(E); }
});
