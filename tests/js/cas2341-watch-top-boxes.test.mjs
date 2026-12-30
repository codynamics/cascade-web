// CAS-2341: flag-on Watch top — Releases + My lists boxes, type icons, one box per status, no Cinema/Home labels.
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
async function setup(on){
  const E = loadEngine();
  const shows = [show(1, "Alpha"), show(2, "Bravo", { status: ["upcoming"], offers: [] })];
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(on);
  E.cascades.length = 0; E.cascades.push({ id: "c", name: "Max", v: 2, styles: {}, combo: {}, seenAdj: {}, dismissed: [] });
  E.oamMoodsListReal();
  E.watchMoods.length = 0;
  E.watchMoods.push(mk({ id: "releases", name: "Releases" }), mk({ id: "me", name: "Me" }), mk({ id: "S", name: "My series", medium: "shows" }));
  const el = { hidden: false, html: "", classList: { remove(){} }, querySelector(){ return null; }, set innerHTML(v){ this.html = v; }, get innerHTML(){ return this.html; } };
  E.window.document.getElementById = id => (id === "watchTop" ? el : null);
  return { E, el };
}
const count = (h, re) => (h.match(re) || []).length;

test("CAS-2341 AC1/AC3: Releases box has 2 stops, My lists has one per list with the TV icon, no Cinema/Home labels", async () => {
  const { E, el } = await setup(true);
  E.setWatchMoodSelDirect("S"); E.renderWatchTop();
  const h = el.html;
  assert.match(h, /stgrplbl">Releases</); assert.match(h, /stgrplbl">My lists</);
  // CAS-2402: the row is now My lists, Releases, Training — slice each box up to the next one.
  const rel = h.slice(h.indexOf("lrel")), mine = h.slice(h.indexOf("lmine"), h.indexOf("lrel"));
  assert.equal(count(rel, /class="moodchip lstop/g), 2);
  assert.equal(count(mine, /class="moodchip lstop/g), 2);
  assert.match(mine.slice(mine.indexOf('data-mood="S"')), /^[^]*?tvicon/);
  assert.doesNotMatch(h, /stgrplbl">(Cinema|Home)</);
});

test("CAS-2341 AC2: a Shows list has 3 status stops (no in_cinema), a Movies list 4", async () => {
  const { E, el } = await setup(true);
  E.setWatchMoodSelDirect("S"); E.renderWatchTop();
  assert.equal(count(el.html, /class="stagestop/g), 3);
  assert.doesNotMatch(el.html, /data-stage="in_cinema"/);
  E.setWatchMoodSelDirect("me"); E.renderWatchTop();
  assert.equal(count(el.html, /class="stagestop/g), 4);
});

test("CAS-2341 AC4: flag off keeps today's Cinema / Home groups and the single mood row", async () => {
  const { E, el } = await setup(false);
  E.setWatchMoodSelDirect("me"); E.renderWatchTop();
  assert.match(el.html, /stgrplbl">Cinema</); assert.match(el.html, /stgrplbl">Home</);
  assert.doesNotMatch(el.html, /lstop|My lists/);
});
