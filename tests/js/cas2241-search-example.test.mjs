// CAS-2241: the comma-search examples the app shows (Database tip, Database tutorial) must find films.
// The examples are read from the app's own text, then run through the real filmMatchesSearch on the
// committed catalogue, so a daily film refresh that empties the example fails this gate.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEngine } from "./engine.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const app = fs.readFileSync(path.join(ROOT, "app_template.html"), "utf8");

const tip = /id="findSearchTip">Use commas to combine, like ([^<]+)</.exec(app);
const tut = /Separate words with commas to combine them, like \\"([^"\\]+)\\"/.exec(app);

test("tip and tutorial both show a comma example, and it is the same one", () => {
  assert.ok(tip, "Database tip has a 'like <example>' example");
  assert.ok(tut, "Database tutorial step 2 has a 'like \"<example>\"' example");
  assert.equal(tip[1].trim(), tut[1].trim(), "tip and tutorial use the same example");
});

test("the example shown on screen finds at least one film in the catalogue", () => {
  const E = loadEngine();
  const q = tip[1].trim();
  assert.ok(q.includes(","), "example is a comma search");
  const n = E.MOVIES.filter(m => E.filmMatchesSearch(m, q)).length;
  assert.ok(n >= 1, `"${q}" finds no films in the catalogue`);
});
