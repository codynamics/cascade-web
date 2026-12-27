// CAS-2357: the shows flag is read once a client exists (boot retry), and the show-aware surfaces repaint when it flips.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, extra = {}){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 2, genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [],
    offers: [{ service: "Netflix", type: "sub", price: null }], score: 80, trailers: [], status: ["included_streaming"], ...extra };
}
const mk = (extra = {}) => ({ id: "L", name: "L", v2: true, find: "genre", styles: [], favs: [], ages: [], awards: "any", years: 0, show: "all", sort: "score", in: [], out: [], rated: [], svc: null, people: "", ...extra });
const mkEl = () => ({ hidden: false, html: "", classList: { remove(){}, contains(){ return false; } }, querySelector(){ return null; }, set innerHTML(v){ this.html = v; }, get innerHTML(){ return this.html; } });
function wire(E, els){
  const shows = [show(1, "Alpha"), show(2, "Bravo", { status: ["upcoming"], offers: [] })];
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  E.cascades.length = 0; E.cascades.push({ id: "c", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [] });
  E.oamMoodsListReal();
  E.watchMoods.length = 0;
  E.watchMoods.push(mk({ id: "releases", name: "Releases" }), mk({ id: "me", name: "Me" }));
  E.window.document.getElementById = id => els[id] || null;
  E.window.lockBodyScroll(false);
  E.window.document.querySelector = () => null;   // the harness document answers every selector, which reads as an open popup
}

test("CAS-2357 AC1: a boot read with no client yet runs once the client arrives, and the flag ends on", async () => {
  const E = loadEngine();
  const els = { watchTop: mkEl() }; wire(E, els);
  let handler = null;
  E.window.addEventListener = (name, fn) => { if(name === "cascade-auth-change") handler = fn; };
  E.window.removeEventListener = () => {};
  const auth = E.CascadeAuth;
  auth.enabled = false; auth.client = null; auth.session = null;
  await E.CascadePersistence.checkBuildGate();
  assert.equal(E.SHOWS_ENABLED, false, "no client: nothing read yet");
  assert.equal(typeof handler, "function", "a retry is armed");
  const calls = [];
  auth.enabled = true;
  auth.client = { from(t){ calls.push(t); const b = { select(){ return b; }, in(){ return b; },
    then(res, rej){ return Promise.resolve({ data: [{ key: "shows_enabled", value: true }], error: null }).then(res, rej); } }; return b; } };
  handler();
  for(let i = 0; i < 20 && !E.SHOWS_ENABLED; i++) await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(calls, ["app_config"]);
  assert.equal(E.SHOWS_ENABLED, true);
  auth.enabled = false; auth.client = null;
});

test("CAS-2357 AC2: the Watch top repaints with RELEASES / MY LISTS when the flag arrives, and back when it leaves", async () => {
  const E = loadEngine();
  const els = { watchTop: mkEl() }; wire(E, els);
  await E.applyShowsFlag(false);
  E.renderWatchTop();
  assert.doesNotMatch(els.watchTop.html, /stgrplbl">My lists</);
  await E.applyShowsFlag(true);
  assert.equal(E.SHOWS.length, 2);
  assert.match(els.watchTop.html, /stgrplbl">Releases</);
  assert.match(els.watchTop.html, /stgrplbl">My lists</);
  await E.applyShowsFlag(false);
  assert.doesNotMatch(els.watchTop.html, /stgrplbl">My lists</);
});

test("CAS-2357 AC3: an open Taste screen shows the MOVIES / SHOWS alert columns once the flag arrives", async () => {
  const E = loadEngine();
  const taste = mkEl(); taste.classList.contains = c => c === "open";
  const body = mkEl();
  const els = { watchTop: mkEl(), tasteScreen: taste, tasteBody: body }; wire(E, els);
  await E.applyShowsFlag(false);
  E.renderTasteScreen();
  const before = body.html;
  await E.applyShowsFlag(true);
  assert.notEqual(body.html, before, "Taste was repainted without a manual render call");
  assert.match(body.html, /Built from your ratings of movies and shows/);
});
