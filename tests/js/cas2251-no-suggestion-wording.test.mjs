// CAS-2251: since CAS-2243 adjustments are automatic. No tutorial step, Help article or Train text may tell the
// member to apply, skip or review suggestions.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const app = fs.readFileSync(path.join(ROOT, "app_template.html"), "utf8");
const BAD = [/tap Apply/i, /apply or skip/i, /Apply to accept/i, /Skip to leave/i, /review (its|the|your) suggestions/i,
  /Review in Taste/i, /suggests adjusting/i, /suggests a change to film scores/i, /marked in gold/i, /Once applied/i];

test("tutorial, Help and Train text never mention applying, skipping or reviewing suggestions", () => {
  for (const re of BAD) assert.ok(!re.test(app), `app_template.html still matches ${re}`);
});

test("step 18 and the Your taste article use the automatic wording", () => {
  assert.ok(app.includes("Cascade adjusts public scores to suit you, automatically. You can change any adjustment yourself in Taste."));
  assert.ok(app.includes("it moves movie scores in that genre up or down to suit you, automatically."));
  assert.ok(app.includes("tap Auto to hand it back"));
});

test("Train has no paused card", () => {
  assert.ok(!/trainPaused"|class="trainpaused"|trainReviewInTaste/.test(app));
});
