// CAS-2223: the push gate went red on 16 Dec because three engine tests cloned "the first unwatched film in the
// live catalogue" and overrode only tmdb_id/status/cinema_date, so a refresh that flipped that film's
// availability_confidence to "estimated" made the clone (correctly) unlisted. cloneCatalogueFilm (engine.mjs)
// now sets every listing-affecting field explicitly. AC2 proves it with both donor shapes; AC3 stops a test
// ever spreading a live catalogue film into a new one without the helper.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEngine, cloneCatalogueFilm } from "./engine.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function plantListedUpcoming(E, donor, id){
  const film = cloneCatalogueFilm(donor, { tmdb_id: id, status: ["upcoming"] });
  E.MOVIES.push(film);
  const c = E.normCascade({ kind: "stream", status: [], imdb: 10.1 });
  c.id = "cas2223-" + id; c.order = 0; c.paused = false; c.name = c.id;
  E.notify[id] = { source: "auto", cascadeIds: [c.id], pinnedTo: [c.id], notIn: [],
    wins: { in_cinema: false, premium: false, rent: false, stream: false }, winsSource: {} };
  return { c, film };
}

for(const [label, donorFields] of [
  ["an estimated donor already in cinemas (Avengers: Doomsday on 16 Dec)", {
    availability_confidence: "estimated", status: ["in_cinema"], cinema_release: true,
    cinema_date: "2026-12-16", window_dates: { upcoming: "2026-07-22", in_cinema: "2026-12-16" },
    release_dates: [{ region: "AU", type: 3, date: "2026-12-16" }], offers: [] }],
  ["a confirmed donor still upcoming", {
    availability_confidence: "confirmed", status: ["upcoming"], cinema_release: true,
    cinema_date: "2027-03-01", window_dates: { upcoming: "2026-09-01", in_cinema: "2027-03-01" },
    release_dates: [{ region: "AU", type: 3, date: "2027-03-01" }], offers: [] }],
]){
  test(`CAS-2223 AC2: a film planted through cloneCatalogueFilm from ${label} lists in Upcoming`, () => {
    const E = loadEngine();
    const base = E.MOVIES.find(m => !E.watched.has(m.tmdb_id));
    const donor = { ...base, ...donorFields };
    const id = -2223000001;
    const saved = E.cascades.slice(), savedTab = E.watchTab, savedStage = E.watchCinemaStage;
    const { c } = plantListedUpcoming(E, donor, id);
    E.cascades.length = 0; E.cascades.push(c);
    try {
      E.setWatchTab("in_cinema"); E.setWatchCinemaStage("upcoming");
      assert.ok(E.watchScopeRows().some(m => m.tmdb_id === id), "the planted film must be in Upcoming rows");
    } finally {
      E.cascades.length = 0; saved.forEach(x => E.cascades.push(x));
      E.setWatchTab(savedTab); E.setWatchCinemaStage(savedStage);
      const i = E.MOVIES.findIndex(m => m.tmdb_id === id); if(i !== -1) E.MOVIES.splice(i, 1);
      delete E.notify[id];
    }
  });
}

test("CAS-2223 AC3: no engine test spreads a live catalogue film into a new film without cloneCatalogueFilm", () => {
  const offenders = [];
  for(const f of fs.readdirSync(HERE)){
    if(!/\.(test\.)?mjs$/.test(f) || f === "engine.mjs" || f === "cas2223-clone-helper.test.mjs") continue;
    const src = fs.readFileSync(path.join(HERE, f), "utf8");
    if(/\{\s*\.\.\.[\w.]*(?:donor|Donor)\w*(?:\(\))?\s*,\s*tmdb_id\b/.test(src)) offenders.push(f);
  }
  assert.deepEqual(offenders, [], "clone live catalogue films through cloneCatalogueFilm (tests/js/engine.mjs), not { ...donor, tmdb_id }");
});
