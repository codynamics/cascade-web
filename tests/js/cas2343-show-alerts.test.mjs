// CAS-2343: a `tv:` notification renders in Alerts with the SHOW tag, and the Shows chip count includes it.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

function show(n, title, extra = {}){
  return { id: `tv:${n}`, media: "show", tmdb_id: n, title, year: "2024", first_air_date: "2022-03-01",
    latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted",
    number_of_seasons: 2, genres: ["Drama"], age_rating: "MA 15+", creators: [], cast: [],
    offers: [{ service: "Netflix", type: "sub", price: null }], score: 86, trailers: [], status: ["included_streaming"], ...extra };
}
async function setup(on = true){
  const E = loadEngine();
  const shows = [show(1, "The Long Quiet")];
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(on);
  E.cascades.length = 0;
  const c = E.normCascade({ kind: "stream", status: [] });
  Object.assign(c, { id: "c1", v: 2, order: 0, paused: false, name: "c1" });
  E.cascades.push(c);
  E.localStorage.setItem("cascade_had_account", "1");
  E.setMovingReady(true);
  const movie = E.MOVIES.find(m => !E.watched.has(m.tmdb_id));
  const now = new Date().toISOString();
  E.realAlerts.length = 0;
  E.realAlerts.push({ id: "n1", movie_id: "tv:1", moment: "show_premiere_week", title: "The Long Quiet", found_at: now, read_at: null });
  return { E, movie, now };
}

test("CAS-2343 AC2: a tv: notification becomes a show row, tagged SHOW, and the Shows chip counts it", async () => {
  const { E, movie, now } = await setup();
  const cp = E.window.CascadePersistence;
  E.realAlerts.push({ id: "n2", movie_id: String(movie.tmdb_id), moment: "hits_stream", title: movie.title, found_at: now, read_at: null });
  const rows = E.movingData().rows;
  const showRow = rows.find(r => r.filmId === "tv:1");
  assert.ok(showRow, "the tv: alert row is built from the show catalogue");
  assert.equal(showRow.reason, "premieres this week");
  assert.equal(E.movingCardHTML(showRow).includes('class="titleic show"'), true, "the card carries the show type icon");
  const counts = E.movingTypeCounts(rows);
  assert.equal(counts.shows, 1);
  assert.equal(counts.all, counts.movies + counts.shows);
  const chips = E.movingTypeChipsHTML(counts);
  assert.match(chips, /Shows 1</);
  assert.match(chips, new RegExp(`All ${counts.all}<`));
  E.setMovingTypeDirect("shows");
  assert.deepEqual(Array.from(E.movingTypeFilter(rows), r => r.filmId), ["tv:1"]);
  E.setMovingTypeDirect("movies");
  assert.equal(E.movingTypeFilter(rows).some(r => r.filmId === "tv:1"), false);
  E.setMovingTypeDirect("all");
  void cp;
});

test("CAS-2343: shows flag off — a tv: row is not drawn and there is no chip row", async () => {
  const { E } = await setup(false);
  assert.equal(E.movingData().rows.some(r => r.filmId === "tv:1"), false);
  assert.equal(E.movingTypeChipsHTML({ all: 1, movies: 1, shows: 0 }), "");
});
