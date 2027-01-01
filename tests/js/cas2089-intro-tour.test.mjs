// CAS-2089: the Watch tutorial is now "Introduction to Cascade" - 20 steps, wording verbatim.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const plain = h => String(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

const NEW = [
  "Here's a quick introduction to Cascade.",
  "Watch is the main area, where every movie Cascade has found for you lives.",
  "Your Watch area is organised into lists. Lists help you organise your viewing for different occasions.",
  null, null,
  "You can make a list for anything: genres you love, movies the family will enjoy, a favourite actor or director, nominated and award-winning movies, a streaming service you have or one you don't, or an empty list you fill yourself, like 'Next watches'.",
  "Edit any list: tap its filter icon. Create your own with + List. There's a full tutorial on lists in Menu › Tutorials.",
  null, null,
  "Every movie has a Cascade score, blended from public and critics' opinion.",
  "Tap ☆ to star a movie in this list. Each list keeps its own stars.",
  null, null,
  "You can set an alert yourself on any single movie.",
  null,
  "Seen it? Say what you thought. Every rating teaches Cascade your taste. The more movies you rate, the better Cascade gets at picking movies you'll love.",
  "This is Taste. What Cascade has learned from your ratings lives here.",
  "As you rate movies, Cascade adjusts public scores to suit you, automatically. You can change any adjustment yourself in Taste.",
  "Switch on alerts for a genre here, so the movies you like most are never missed at the cinema, on rental or on streaming.",
  "That's the introduction. You can replay it any time from Tutorials in the menu.",
];
// Steps whose text must equal staging b2f7898's (1-based step numbers in the new tour).
const UNCHANGED = {
  4: "Releases is your main list. It runs from upcoming and now showing to rental and streaming, in every genre.",   // CAS-2367; CAS-2377: shows_enabled off (the engine default) names no Movies/Shows buttons
  5: "Some lists have been created from the questions you answered during account creation.",
  8: "Each list lets you see its movies by viewing status.",
  9: "This is a movie card.",
  12: "Expanded, a movie card shows its trailers. Tap one to watch it.",
  13: "Invite friends to watch a movie with you. They get a link with the movie and a simple Yes / No, no app needed, so you can see who's in.",
  15: "This shows which lists a movie appears in. Add or remove a movie from any list.",
};

test("CAS-2089: watch tour is titled Introduction to Cascade with 20 steps", () => {
  assert.equal(E.TOURS.watch.title, "Introduction to Cascade");
  assert.equal(E.TOURS.watch.steps.length, 20);
});
test("CAS-2089: every step's text matches the ticket wording", () => {
  E.TOURS.watch.steps.forEach((st, i) => {
    const want = NEW[i] ?? UNCHANGED[i + 1];
    assert.ok(want, `step ${i + 1} has an expected string`);
    assert.equal(plain(st.html), want, `step ${i + 1}`);
  });
});
test("CAS-2377: step 4 names the Movies and Shows buttons only when shows_enabled is on", () => {
  const step4 = E.TOURS.watch.steps[3];
  try {
    E.setShowsEnabledDirect(true);
    assert.equal(plain(step4.html), "Releases is your main list. Use the Movies and Shows buttons to switch. Movies runs from upcoming and now showing to rental and streaming, in every genre.");
    E.setShowsEnabledDirect(false);
    assert.doesNotMatch(plain(step4.html), /Movies|Shows/);
  } finally { E.setShowsEnabledDirect(false); }
});
test("CAS-2436/2437: intro step 19 names the shows controls only when shows_enabled is on; Lists has a separate Shows only step", () => {
  const s19 = E.TOURS.watch.steps[18], steps = E.TOURS.moods.steps;
  const s13 = steps.find(s => /How far back/.test(String(s.html))), s14 = steps[steps.indexOf(s13) + 1];
  try {
    E.setShowsEnabledDirect(true);
    assert.match(plain(s19.html), /Shows have their own alerts switch too\.$/);
    assert.equal(plain(s14.html), "The Shows only filters narrow shows by status, length and progress.");
    assert.deepEqual([...s14.sel], ["#oamMoreSec .morebody > .moregrp.tvg"]);
    assert.ok(s14.needsShows);
    assert.ok(!s13.sel.some(x => /tvg/.test(x)));
    E.setShowsEnabledDirect(false);
    assert.doesNotMatch(plain(s19.html), /Shows/);
    assert.doesNotMatch(plain(s13.html), /Shows/);
  } finally { E.setShowsEnabledDirect(false); }
});
