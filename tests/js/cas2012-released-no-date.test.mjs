// CAS-2012: a `released` film with no cinema date is never "upcoming" - not in the Watch Upcoming list, not in
// the day +1 catch-up's "coming" stage - so every film in an alert batch has an Alerts section.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEngine } from "./engine.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const E = loadEngine();
const film = (claimed, extra) => ({
  tmdb_id: -201201, title: "CAS-2012 fixture", year: "2016", status: claimed.slice(), claimedStatus: claimed.slice(),
  cinema_date: null, release_dates: [], offers: [], availability_confidence: "confirmed", ...extra,
});

test("deriveStatus keeps a dateless, offerless `released` film as released", () => {
  assert.deepEqual(Array.from(E.deriveStatus(film(["released"]))), ["released"]);
});

test("a dateless offerless film the pipeline calls upcoming is still upcoming", () => {
  assert.deepEqual(Array.from(E.deriveStatus(film(["upcoming"]))), ["upcoming"]);
});

test("the catch-up shim puts no film outside the stage's standing in a stage (Alerts sections add up)", () => {
  const user = { userId: "u1", langs: ["en"], subServices: ["Netflix"], storeServices: [], servicesOnly: false,
    filmStatuses: [], criteria: { v: 2, styles: { Drama: { bar: 0, al: {} }, Comedy: { bar: 0, al: {} },
      Thriller: { bar: 0, al: {} }, Crime: { bar: 0, al: {} } } }, moods: [{ id: "me", name: "Me", show: "40", watched: true, v2: true }] };
  const out = JSON.parse(execFileSync("node", [path.join(ROOT, "monitor", "catchup_shim.mjs")],
    { input: JSON.stringify({ users: [user] }), encoding: "utf8", cwd: ROOT })).u1;
  const byId = new Map(E.MOVIES.map(m => [String(m.tmdb_id), m]));
  for (const id of out.coming) assert.equal(E.primaryStatus(byId.get(id)), "upcoming", id);
  for (const id of out.cinema) assert.ok(["opening_week", "in_cinema"].includes(E.primaryStatus(byId.get(id))), id);
  assert.ok(!out.coming.includes("379170"), "released 2016 film is not a coming-to-cinemas pick");
});
