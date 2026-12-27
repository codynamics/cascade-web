// CAS-2111: the day-2 reminder shows the knows-you %, and is absent at 40%+.
import test from "node:test";
import assert from "node:assert/strict";
import { loadEngine } from "./engine.mjs";

const E = loadEngine();
const base = (o = {}) => ({ signedIn: true, now: Date.parse("2026-11-22T00:00:00Z"), createdAt: "2026-11-20T10:00:00Z",
  ratings: 0, adj: null, seen: { rem: 0, taste: false }, tutorialShownThisVisit: false, cardShownThisVisit: false,
  blocked: false, ...o });

test("reminder text carries the current % and the cross is its only button", () => {
  const html = E.rnudgeCardHTML("reminder", "", 23);
  assert.match(html, /Cascade knows you 23% — rating movies you've seen raises it\./);
  assert.equal((html.match(/<button/g) || []).length, 1);
});
test("reminder absent at 40%+, present at 39%", () => {
  assert.equal(E.rnudgeDecide(base({ knows: 39 })), "reminder");
  assert.equal(E.rnudgeDecide(base({ knows: 40 })), null);
  assert.equal(E.rnudgeDecide(base({ knows: 85 })), null);
});
test("tapping the reminder (not the cross) opens Train Cascade", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
  assert.match(app, /kind==="reminder" && !e\.target\.closest\("\.x"\)\)\{ logEvent\("taste_reminder_open",\{\}\); retire\(\); window\.knowsYouOpenTrain\(\)/);
});
