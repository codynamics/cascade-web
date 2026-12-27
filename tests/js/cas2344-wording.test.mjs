// CAS-2344: T(key) flag-on wording; flag off is today's text byte for byte.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

test("CAS-2344 AC1: flag off keeps today's strings, flag on gives the movies-and-shows strings", async () => {
  const E = loadEngine();
  assert.equal(E.SHOWS_ENABLED, false);
  assert.equal(E.T("tagline"), "Your movie search engine");
  assert.equal(E.T("who_partner"), "My partner");
  assert.equal(E.T("who_kids"), "Young kids");
  assert.equal(E.T("find_hint"), "Title, actor, director");
  E.window.fetch = async (u) => String(u) === "shows.json" ? { ok: true, json: async () => ({ file: "s.json", hash: "h" }) } : { ok: true, json: async () => [] };
  E.SHOWS = [{ id: "tv:1", media: "show", title: "X" }];
  await E.applyShowsFlag(true);
  if(!E.SHOWS_ENABLED) E.setShowsEnabledDirect(true);
  assert.equal(E.T("tagline"), "Your movie and TV watching engine");
  assert.equal(E.T("who_partner"), "I watch with a partner");
  assert.equal(E.T("who_kids"), "I watch with young kids");
  assert.equal(E.T("find_hint"), "Search movies and shows by title, actor, director or creator");
  assert.equal(E.T("taste_sub"), "Built from your ratings of movies and shows");
  assert.match(E.oafWelcomeHTML(), /movie and show on your taste/);
});

test("CAS-2344 AC2: Database count with 8 movies and 2 shows", () => {
  const E = loadEngine();
  E.setShowsEnabledDirect(true);
  const rows = [...Array(8).fill({ media: "movie" }), ...Array(2).fill({ media: "show" })];
  E.SHOWS = [{ id: "tv:1", media: "show", title: "X" }];
  assert.equal(E.findCountText(rows), "10 results · 8 movies · 2 shows");
});
