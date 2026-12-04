// CAS-1925: bench tests for the first-days cards and the sign-up code (FIRSTDAYS-006, -009 card half, -011; MEMB-013).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { loadEngine } from "./engine.mjs";

const read = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const E = loadEngine();
const CREATED = "2026-11-20T10:00:00Z";                       // 21:00 on the 20th, Sydney
const at = (iso) => Date.parse(iso);
const AGE1 = at("2026-11-21T00:00:00Z"), AGE2 = at("2026-11-22T00:00:00Z");   // 1 and 2 Sydney days old
const base = (o = {}) => ({ signedIn: true, now: AGE2, createdAt: CREATED, ratings: 0, adj: null,
  seen: { rem: 0, taste: false }, tutorialShownThisVisit: false, cardShownThisVisit: false, blocked: false, ...o });

// FIRSTDAYS-006
test("FIRSTDAYS-006: the reminder starts at account age 2 days and stops at 5 ratings", () => {
  assert.equal(E.rnudgeDecide(base({ now: AGE1 })), null);
  assert.equal(E.rnudgeDecide(base({ now: AGE2, ratings: 4 })), "reminder");
  assert.equal(E.rnudgeDecide(base({ now: AGE2, ratings: 5 })), null);
});
test("FIRSTDAYS-006: never a rating sheet, has a dismiss cross, at most 3 showings, counted in view.rnudge.rem", () => {
  const html = E.rnudgeCardHTML("reminder", "");
  assert.match(html, /class="x"[^>]*aria-label="Dismiss"/);
  assert.equal((html.match(/<button/g) || []).length, 1, "only the cross");
  assert.doesNotMatch(html, /Seen any of these|sheet/i);
  assert.equal(E.rnudgeDecide(base({ seen: { rem: 2 } })), "reminder");
  assert.equal(E.rnudgeDecide(base({ seen: { rem: 3 } })), null);
  const app = read("app_template.html");
  assert.match(app, /rnudgeMap\.rem=\(rnudgeMap\.rem\|\|0\)\+1; pushViewField\("rnudge", rnudgeMap\)/);
});
test("FIRSTDAYS-006: never in a visit that already showed a tutorial or banner", () => {
  assert.equal(E.rnudgeDecide(base({ tutorialShownThisVisit: true })), null);
});
test("FIRSTDAYS-006: the shown and dismiss events are recorded", () => {
  const app = read("app_template.html");
  assert.match(app, /logEvent\("taste_reminder_shown",\{n:rnudgeMap\.rem\}\)/);
  assert.match(app, /kind==="taste"\?"taste_card_dismiss":"taste_reminder_dismiss"/);
});

// FIRSTDAYS-009 (the app half: one card or banner per visit, never a pop-up; the one email/push a day half is monitor/tests/test_cas1925_firstdays_caps.py)
test("FIRSTDAYS-009: at most one card per visit, and a card never follows a banner", () => {
  for (const kind of [{ ratings: 0 }, { ratings: 10, adj: { pts: 6, text: "x" } }]) {
    assert.equal(E.rnudgeDecide(base({ ...kind, cardShownThisVisit: true })), null);
    assert.equal(E.rnudgeDecide(base({ ...kind, tutorialShownThisVisit: true })), null);
  }
});
test("FIRSTDAYS-009: the card sits in an in-page slot, not a modal or sheet", () => {
  const html = E.rnudgeCardHTML("taste", "x");
  assert.match(html, /role="note"/);
  assert.doesNotMatch(html, /role="dialog"|aria-modal|class="sheet/);
  assert.match(read("app_template.html"), /<div id="rnudgeSlot"><\/div>/);
});

// FIRSTDAYS-011
test("FIRSTDAYS-011: no one-off rating exercise exists in the app, the monitor or the functions", () => {
  const files = ["app_template.html"];
  for (const d of ["monitor", "supabase/functions"]) {
    const walk = (dir) => readdirSync(new URL("../../" + dir, import.meta.url), { withFileTypes: true }).forEach((e) => {
      const rel = dir + "/" + e.name;
      if (e.isDirectory()) { if (e.name !== "tests" && e.name !== "__pycache__" && e.name !== "node_modules") walk(rel); }
      else if (/\.(py|ts|js|mjs|html|txt)$/.test(e.name)) files.push(rel);
    });
    walk(d);
  }
  const hits = files.filter((f) => /Seen any of these|rate[_ ]some[_ ]films|rating_reminder_email|rating_push/i.test(read(f)));
  assert.deepEqual(hits, []);
  assert.ok(files.length > 5, "scanned the monitor and functions too");
});

// MEMB-013 (the redeem call itself is cas1565-promo-code.test.mjs)
test("MEMB-013: the code CASCADEFRIENDS is worth 12 months", () => {
  assert.match(read("supabase/schema.sql"), /values \('CASCADEFRIENDS', 12, /);
  assert.match(read("supabase/schema.sql"), /expires_at := now\(\) \+ make_interval\(months => c\.months\)|exp := now\(\) \+ make_interval\(months => c\.months\)/);
});
test("MEMB-013: applying the code says free year, never free month", () => {
  const offer = { innerHTML: "" }, sub = { textContent: "" };
  E.window.document.getElementById = (id) => (id === "membOffer" ? offer : id === "membSub" ? sub : null);
  E.window.document.querySelector = () => null;
  E.membPromoApplied();
  assert.match(offer.innerHTML, /Your first year is free with your code/);
  assert.equal(sub.textContent, "Start your free year of Cascade.");
  assert.doesNotMatch(offer.innerHTML + sub.textContent, /free month/i);
  assert.doesNotMatch(read("app_template.html"), /Start your free month/);
});
