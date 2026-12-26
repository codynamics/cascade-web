// CAS-2346: a show is stored as movie_id 'tv:<tmdb id>' in user_films / film_watch. The app's sync code must
// ignore such rows silently (never throw, never mark a film, never treat 'tv:123' as film 123) until the
// shows catalogue is wired in.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("CAS-2346: applyFilmRows ignores a tv: user_films row without throwing", () => {
  const E = loadEngine();
  const CP = E.CascadePersistence;
  assert.doesNotThrow(() => CP.applyFilmRows([
    { user_id: "u1", movie_id: "tv:123", status: "liked" },
    { user_id: "u1", movie_id: "tv:124", status: "notfor" },
  ]));
  assert.equal(E.watched.has(123), false, "tv:123 must not be read as film 123");
  assert.equal(E.blocked.has(124), false, "tv:124 must not be read as film 124");
  assert.equal(E.watched.size, 0);
  assert.equal(E.blocked.size, 0);
});

test("CAS-2346: a tv: row beside a real film row leaves the film applied", () => {
  const E = loadEngine();
  const CP = E.CascadePersistence;
  CP.applyFilmRows([
    { user_id: "u1", movie_id: "tv:123", status: "liked" },
    { user_id: "u1", movie_id: "123", status: "liked" },
  ]);
  assert.equal(E.watched.has(123), true);
  assert.equal(E.watched.size, 1);
});

test("CAS-2346: applyWatchRows ignores a tv: film_watch row without throwing", () => {
  const E = loadEngine();
  const CP = E.CascadePersistence;
  assert.doesNotThrow(() => CP.applyWatchRows([
    { user_id: "u1", movie_id: "tv:123", windows: ["stream"], sources: { stream: "manual" } },
  ]));
});
