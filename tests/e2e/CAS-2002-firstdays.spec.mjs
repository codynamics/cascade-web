// CAS-2002: FIRSTDAYS-003 (day 0: the Watch tutorial is offered on the first Watch visit; Alerts is empty) and
// FIRSTDAYS-007 (the Taste card after 10+ ratings and a real adjustment of 5+ points).
// Guest-mode and network-free, like CAS-1708-banners.spec.mjs / CAS-1916-firstdays-010.spec.mjs: the device is made to
// look like a signed-in account (a brand new one for 003), everything else is the shipped app.
// 007's ratings are the ones qa/sim picks with the app's own engine (qa/sim/seed_ratings.mjs - the same rows
// `python -m qa.sim.ratings prepare` writes for a QA account), applied the way sign-in applies a member's verdicts.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";
import { pickRatings } from "../../qa/sim/seed_ratings.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function signedInAccount(page, daysOld, tutSeen = {}){
  await page.evaluate(([days, seen]) => {
    const a = window.CascadeAuth;
    a.enabled = true; a.status = "signed-in";
    a.user = { id: "cas2002-user", email: "cas2002@example.com", created_at: new Date(Date.now() - days * 86_400_000).toISOString() };
    localStorage.setItem("cascade_had_account", "1");
    const cp = window.CascadePersistence;
    cp.accountActive = () => true;
    cp.agentFilmsReady = true; cp.filmWatchReady = true; cp.userPrefsReady = true;
    movingReady = true; cascadesReady = true; realAlerts = [];
    tutSeenMap = seen; tutVisitShown = false; tutVisitState = {};
    rnudgeMap = { rem: 0, taste: false }; rnudgeVisit = null; rnudgeVisitGone = false;
    render();
  }, [daysOld, tutSeen]);
}
const events = (page, type) => page.evaluate(t => usageLog.filter(e => e.type === t).length, type);

test("FIRSTDAYS-003: day 0 - the first Watch visit offers the Watch tutorial (it starts on a tap, not by itself); Alerts is empty", async ({ page }) => {
  await guestOnboarded(page);
  await signedInAccount(page, 0);

  // The first Watch visit: the tutorial is offered, and it has not started by itself.
  const ban = page.locator("#tutbanSlot .tutban");
  await expect(ban).toBeVisible();
  await expect(ban.locator(".tutbant")).toHaveText("Introduction to Cascade");
  await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);

  // Alerts is empty: the plain empty copy, no film rows.
  await page.locator("#movingBtn").click();
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await expect(page.locator("#movingBody .mvempty .mvemptymain")).toHaveText("No alerts today.");
  await expect(page.locator("#movingBody .mvempty .mvemptysub")).toHaveText("Nothing new yet. You'll see it here first.");
  await expect(page.locator("#movingGroups")).toHaveCount(0);
  await page.evaluate(() => closeMovingScreen());

  // One tap on the banner starts the Watch tutorial.
  await page.locator("#tutbanSlot .tutban .tutbango").click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  expect(await page.evaluate(() => tutKey)).toBe("watch");
});

async function tasteCardDay(page, skew){
  await guestOnboarded(page);
  // A member with 10 ratings has long since taken the Watch tour; otherwise its banner takes the visit's one card slot.
  await signedInAccount(page, 12, { watch: { played: true, started: true, dismissed: 0, shown: 1 } });
  const picked = pickRatings(10, skew);
  expect(picked.ratings).toBe(10);
  const adj = await page.evaluate(rows => {
    window.CascadePersistence.applyFilmRows(rows);
    // Like the Node picker (qa/sim/seed_ratings.mjs): the one v2 agent exists (CAS-2085) and every genre is switched on explicitly in the own list.
    // Onboarding leaves the list on Action only, and CAS-2104 ignores suggestions in genres that are in none of the member's lists.
    cascades.length = 0; cascades.push({ id: "seed", name: "Taste", v: 2, combo: {}, applied: {}, skipped: {}, appliedSeeded: true, seenAdj: {}, dismissed: [], styles: {} });
    oaOwnLists().forEach(m => { m.styles = [...ALL_GENRES]; });   // CAS-2149: a list counts only genres it explicitly picks
    invalidateComputeCaches();
    // The sign-in render above drew a reminder for 0 ratings and a visit keeps its card; start the visit afresh now the ratings are in.
    rnudgeMap = { rem: 0, taste: false }; rnudgeVisit = null; rnudgeVisitGone = false;
    rnudgeSync();
    return rnudgeRatingsCount() >= 10 ? rnudgeBestAdjustment() : null;
  }, picked.rows);
  return adj;
}

test("FIRSTDAYS-007: 10 skewed ratings -> the Taste card names the strongest adjustment; See Taste opens Taste; shown once; events recorded", async ({ page }) => {
  const adj = await tasteCardDay(page, true);
  expect(adj && Math.abs(adj.pts)).toBeGreaterThanOrEqual(5);
  const card = page.locator("#rnudgeSlot .rnudge");
  await expect(card).toHaveAttribute("data-k", "taste");
  await expect(card.locator(".t")).toHaveText("Cascade has learned something");
  await expect(card.locator(".s")).toHaveText(adj.text);
  expect(await events(page, "taste_card_shown")).toBe(1);

  await card.locator(".go").click();
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  expect(await events(page, "taste_card_open")).toBe(1);

  // Shown once: it is retired for good, so a later re-render or a new visit does not bring it back.
  await page.evaluate(() => { closeAgentsScreen(); rnudgeVisit = null; rnudgeVisitGone = false; rnudgeSync(); });
  await expect(page.locator("#rnudgeSlot .rnudge")).toHaveCount(0);
  expect(await events(page, "taste_card_shown")).toBe(1);
});

test("FIRSTDAYS-007: dismissing the Taste card records taste_card_dismiss and it never returns", async ({ page }) => {
  await tasteCardDay(page, true);
  const card = page.locator("#rnudgeSlot .rnudge");
  await expect(card).toHaveAttribute("data-k", "taste");
  await card.locator(".x").click();
  await expect(card).toHaveCount(0);
  expect(await events(page, "taste_card_dismiss")).toBe(1);
  await page.evaluate(() => { rnudgeVisit = null; rnudgeVisitGone = false; rnudgeSync(); });
  await expect(page.locator("#rnudgeSlot .rnudge")).toHaveCount(0);
  expect(await events(page, "taste_card_shown")).toBe(1);
});

test("FIRSTDAYS-007 negative: 10 ratings with no 5-point adjustment show no Taste card", async ({ page }) => {
  await tasteCardDay(page, false);
  await expect(page.locator("#rnudgeSlot .rnudge")).toHaveCount(0);
  expect(await events(page, "taste_card_shown")).toBe(0);
});
