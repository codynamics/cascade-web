// CAS-1912: the staging-only film overlay. Production never fetches it, staging applies it, a failed fetch changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const ROW = { tmdb_id: null, status: ["in_cinema"], cinema_date: "2026-12-03", release_date: "2026-12-03", offers: [] };

function withConfig(cfg, fetchImpl, body){
  const savedCfg = E.window.CASCADE_CONFIG, savedFetch = E.window.fetch;
  E.window.CASCADE_CONFIG = cfg;
  E.window.fetch = fetchImpl;
  return Promise.resolve(body()).finally(() => { E.window.CASCADE_CONFIG = savedCfg; E.window.fetch = savedFetch; });
}
const cfg = env => ({ ENV: env, SUPABASE_URL: "https://stg.example.supabase.co", SUPABASE_ANON_KEY: "anon" });

test("CAS-1912: production never makes the overlay fetch", async () => {
  let calls = 0;
  await withConfig(cfg("production"), async () => { calls++; return { ok: true, json: async () => [] }; }, async () => {
    assert.equal(await E.applyStagingOverlay(), false);
  });
  assert.equal(calls, 0);
});

test("CAS-1912: staging replaces status, dates and offers of the overlaid film only", async () => {
  const film = E.MOVIES[0], other = E.MOVIES[1];
  const before = JSON.stringify(other);
  const row = { ...ROW, tmdb_id: film.tmdb_id, offers: [{ service: "Netflix", type: "subscription", price: null, format: "HD" }],
                status: ["included_streaming"] };
  const saved = JSON.stringify(film);
  let url = "";
  await withConfig(cfg("staging"), async u => { url = u; return { ok: true, json: async () => [row] }; }, async () => {
    assert.equal(await E.applyStagingOverlay(), true);
  });
  assert.match(url, /\/rest\/v1\/qa_film_overlay/);
  assert.equal(JSON.stringify(film.status), JSON.stringify(["included_streaming"]));
  assert.equal(film.cinema_date, "2026-12-03");
  assert.equal(film.offers[0].service, "Netflix");
  assert.equal(JSON.stringify(film.window_dates), JSON.stringify({ included_streaming: "2026-12-03" }));
  E.setToday(E.TODAY || "2026-12-03");                                   // an overlaid film's status survives a re-derive
  assert.equal(JSON.stringify(film.status), JSON.stringify(["included_streaming"]));
  assert.equal(JSON.stringify(other), before);
  Object.assign(film, JSON.parse(saved)); delete film._overlay;
});

test("CAS-1912: a failed overlay fetch leaves the catalogue unchanged", async () => {
  const before = JSON.stringify(E.MOVIES.slice(0, 20));
  for(const f of [async () => { throw new Error("offline"); }, async () => ({ ok: false }), async () => ({ ok: true, json: async () => ({ not: "a list" }) })]){
    await withConfig(cfg("staging"), f, async () => { assert.equal(await E.applyStagingOverlay(), false); });
  }
  assert.equal(JSON.stringify(E.MOVIES.slice(0, 20)), before);
});
