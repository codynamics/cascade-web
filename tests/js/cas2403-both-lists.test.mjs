// CAS-2403: a list can hold movies, shows or both. Each type is ranked and cut on its own; in the list the two take turns.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const criteria = { id: "cas2403", name: "Agent", v: 2, styles: { Drama: { bar: 1, al: { cinema: false, rent: false, stream: false } } }, combo: {} };
const movie = (n, rating, extra = {}) => ({ tmdb_id: 92403000 + n, title: `Movie ${n}`, genres: ["Drama"], status: ["included_streaming"], language: "en",
  wm_critic_score: null, wm_user_rating: rating, _fixture: true, availability_confidence: "confirmed",
  offers: [{ service: "Amazon Prime Video", type: "sub", price: null, format: null }], cinema_release: false, ...extra });
const show = (n, score, extra = {}) => ({ id: `tv:${n}`, media: "show", tmdb_id: n, title: `Show ${n}`, year: "2024", first_air_date: "2022-03-01",
  latest_season_air_date: "2024-03-01", status_tmdb: "Returning Series", show_type: "Scripted", number_of_seasons: 2, genres: ["Drama"],
  age_rating: "MA 15+", creators: [], cast: [], offers: [{ service: "Netflix", type: "sub", price: null }], score, trailers: [],
  status: ["included_streaming"], ...extra });
const mood = (extra = {}) => ({ ...E.oamMoodDefaultFields(), id: "both", name: "Both", medium: "both", favs: ["Drama"], find: "genre", show: "all", showShows: "all", sort: "score", svc: null, ...extra });

async function withBoth(movies, shows, m, fn){
  const saved = { movies: [...E.MOVIES], moods: [...E.watchMoods], cascades: [...E.cascades] };
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => shows };
  await E.applyShowsFlag(true);
  E.SHOWS = shows;   // applyShowsFlag loads the catalogue once per engine; each test brings its own
  E.MOVIES.length = 0; movies.forEach(x => E.MOVIES.push(x));
  E.watchMoods.length = 0; E.watchMoods.push(m);
  E.cascades.length = 0; E.cascades.push(criteria);
  E.invalidateComputeCaches();
  E.setWatchMoodSelDirect(m.id); E.setWatchTabDirect("stream");
  try{ return fn(); }
  finally{
    E.MOVIES.length = 0; saved.movies.forEach(x => E.MOVIES.push(x));
    E.watchMoods.length = 0; saved.moods.forEach(x => E.watchMoods.push(x));
    E.cascades.length = 0; saved.cascades.forEach(x => E.cascades.push(x));
    E.invalidateComputeCaches();
  }
}
const movies3 = () => [movie(1, 9), movie(2, 8), movie(3, 7)];
const shows2 = () => [show(1, 90), show(2, 80)];
const streaming = () => {
  const g = E.listingGroups(E.oamVisibleRows().rows, null).find(x => x.g === "included_streaming");
  return g ? Array.from(g.items, r => r.title) : [];
};

test("CAS-2403 AC1: a Both list's Streaming order takes turns — movie1, show1, movie2, show2, movie3", async () => {
  await withBoth(movies3(), shows2(), mood(), () => {
    assert.deepEqual(streaming(), ["Movie 1", "Show 1", "Movie 2", "Show 2", "Movie 3"]);
  });
});

test("CAS-2403 AC1: Best N is separate per type — 2 movies and 1 show gives movie1, show1, movie2", async () => {
  await withBoth(movies3(), shows2(), mood({ show: "20", showShows: "20" }), () => {
    E.OAM_SHOW_N["2"] = 2; E.OAM_SHOW_N["1"] = 1;
    try{
      E.watchMoods[0].show = "2"; E.watchMoods[0].showShows = "1";
      assert.deepEqual(streaming(), ["Movie 1", "Show 1", "Movie 2"]);
    } finally { delete E.OAM_SHOW_N["2"]; delete E.OAM_SHOW_N["1"]; }
  });
});

test("CAS-2403 AC2: a show-only filter removes non-ended shows and leaves the movies", async () => {
  const shows = [show(1, 90, { status_tmdb: "Ended" }), show(2, 80)];
  await withBoth(movies3(), shows, mood({ showStatus: "ended" }), () => {
    assert.deepEqual(streaming(), ["Movie 1", "Show 1", "Movie 2", "Movie 3"]);
  });
});

test("CAS-2403 AC2: Off on a main genre removes both a movie and a show with that main genre", async () => {
  const movies = [...movies3(), movie(4, 6, { genres: ["Comedy"] })];
  const shows = [...shows2(), show(3, 70, { genres: ["Comedy"] })];
  await withBoth(movies, shows, mood({ favs: ["Drama", "Comedy"], styles: ["Drama", "Comedy"] }), () => {
    assert.ok(streaming().includes("Movie 4") && streaming().includes("Show 3"), "both Comedy titles are in while Comedy is on");
    E.watchMoods[0].favs = ["Drama"]; E.watchMoods[0].styles = ["Drama"];
    E.invalidateComputeCaches();
    const t = streaming();
    assert.equal(t.includes("Show 3"), false, "the Comedy show is out");
    assert.equal(t.includes("Movie 4"), false, "the Comedy movie is out");
    assert.equal(t.length, 5);
  });
});

test("CAS-2403 AC4: a list saved with no medium is a Movies list — same members, no shows", async () => {
  const old = mood(); delete old.medium; delete old.showShows;
  await withBoth(movies3(), shows2(), old, () => {
    assert.equal(E.moodMedium(old), "movies");
    assert.deepEqual(streaming(), ["Movie 1", "Movie 2", "Movie 3"]);
  });
});

test("CAS-2403: a Both list accepts a movie and a show by hand; Shows lists still refuse movies", async () => {
  await withBoth(movies3(), shows2(), mood({ handOnly: true, find: "empty" }), () => {
    assert.equal(E.oamToggleShowInMood("tv:1", "both"), true);
    assert.deepEqual(Array.from(E.watchMoods[0].in), ["tv:1"]);
    assert.equal(E.moodMedium({ medium: "shows" }), "shows");
    assert.equal(E.moodHasShows(E.watchMoods[0]), true);
    assert.equal(E.moodHasMovies(E.watchMoods[0]), true);
  });
});

test("CAS-2403: a new list defaults to Both, and the type can be changed on an existing list", async () => {
  await withBoth(movies3(), shows2(), mood({ medium: "movies" }), () => {
    assert.equal(E.oamMoodDraftFrom(null).medium, "both");
    const body = { innerHTML: "" };
    E.window.document.getElementById = id => id === "watchSheetBody" ? body : null;
    E.oamDraft = E.oamMoodDraftFrom(E.watchMoods[0]);
    assert.equal(E.oamDraft.medium, "movies");
    E.setOamDraftMedium("both");
    assert.equal(E.oamDraft.medium, "both");
    E.renderOamMoodSheetBody();
    assert.equal(E.oamMoodFromDraft(E.oamDraft).medium, "both");
    assert.equal(E.oamMoodFromDraft(E.oamDraft).showShows, "all");   // this fixture list stored showShows "all"
    assert.equal(E.oamMoodDraftFrom(null).showShows, "40", "a new Both list cuts shows at Best 40");
    assert.match(body.innerHTML, /data-medium="both"/);
    assert.match(body.innerHTML, /take turns in the list/);
  });
});
