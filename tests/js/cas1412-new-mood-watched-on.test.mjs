// CAS-1412: a new mood starts with "Include watched" on; existing and built-in moods are untouched.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();

test("CAS-1412 AC1a (CAS-2293): a brand-new draft starts with no rated verdicts", () => {
  assert.equal(E.oamMoodDraftFrom(null).rated.size, 0);
});

test("CAS-1412 AC1b: editing a stored mood with watched:false keeps it off", () => {
  const mood = { ...E.oamMoodDefaultFields(), id:"cas1412-mood", name:"Stored", watched:false };
  assert.equal(E.oamMoodDraftFrom(mood).rated.size, 0);
});

test("CAS-1412 AC1c: Find's Save as mood prefill has watched on", () => {
  assert.equal(E.oamFindPrefillFields("Tom Cruise", null).watched, undefined);
});

test("CAS-1412 AC1d: oamMoodDefaultFields stays watched:false so built-ins are unchanged", () => {
  assert.equal(E.oamMoodDefaultFields().watched, false);
});

// ---- CAS-2293: a list's `rated` verdicts; migration from the old Include-watched switch ----
const ALL_RATED = ["wow","liked","enjoyed","soso"];


test("CAS-2293: excludeWatched:false / watched:true migrates to all four verdicts", () => {
  assert.deepEqual([...E.oamMoodRated({ excludeWatched:false })], ALL_RATED);
  assert.deepEqual([...E.oamMoodRated({ watched:true })], ALL_RATED);
});
test("CAS-2293: anything else migrates to []", () => {
  assert.deepEqual([...E.oamMoodRated({})], []);
  assert.deepEqual([...E.oamMoodRated({ watched:false })], []);
  assert.deepEqual([...E.oamMoodRated({ excludeWatched:true })], []);
});
test("CAS-2293: a stored rated array wins and never offers Disliked or Never", () => {
  assert.deepEqual([...E.oamMoodRated({ rated:["wow","disliked","notfor"], watched:true })], ["wow"]);
  assert.deepEqual([...E.oamMoodRated({ rated:[], watched:true })], []);
});
