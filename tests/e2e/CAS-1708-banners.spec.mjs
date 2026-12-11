// CAS-1708 stage 2 (part E): tutorial banner placement, visit counting, dismiss and played rules - in the push gate.
// tutorials.spec.mjs holds the same CAS-1702 behaviours but runs in e2e-full only, so a case needs its own gated test.
// Waits are on settled state (a visible banner, an open screen), never fixed sleeps (CAS-1704).
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function fakeSignedIn(page, daysAgo){
  await page.evaluate(days => {
    const a = window.CascadeAuth;
    a.enabled = true; a.status = "signed-in";
    a.user = { id: "cas1708-user", email: "cas1708@example.com", created_at: new Date(Date.now() - days * 86_400_000).toISOString() };
    tutSeenMap = {}; tutVisitShown = false; tutVisitState = {};
    render();
  }, daysAgo);
}
/** A new visit: hidden for `mins` minutes on a stubbed clock, then back to the foreground. */
async function awayFor(page, mins){
  await page.evaluate(m => {
    const real = Date.now.bind(Date);
    window.__clockOff = window.__clockOff || 0;
    Date.now = () => real() + window.__clockOff;
    const vis = v => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }); document.dispatchEvent(new Event("visibilitychange")); };
    vis("hidden");
    window.__clockOff += m * 60_000;
    vis("visible");
  }, mins);
}
/** True when `a` comes before `b` in document order. */
const before = (page, a, b) => page.evaluate(([x, y]) => {
  const ea = document.querySelector(x), eb = document.querySelector(y);
  return !!(ea && eb && (ea.compareDocumentPosition(eb) & Node.DOCUMENT_POSITION_FOLLOWING));
}, [a, b]);

test("CAS-1708 E1: banners from day one carry '1 minute', a line about the screen, View tutorial and ✕", async ({ page }) => {
  await guestOnboarded(page);
  await fakeSignedIn(page, 0);
  const ban = page.locator("#tutbanSlot .tutban");
  await expect(ban).toBeVisible();
  await expect(ban.locator(".tutbant")).toHaveText("Introduction to Cascade");
  await expect(ban.locator(".tutbans")).toHaveText("Take the 1-minute tour");   // CAS-1784 copy
  await expect(ban.locator(".tutbango")).toHaveText("View tutorial");
  await expect(ban.locator(".tutbanx")).toBeVisible();
  await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);   // the tour does not start itself
});

test("CAS-1708 E2: placements - Watch under the status boxes above the first section; Taste under 'Built from'; Alerts above Period; Database under the heading above search", async ({ page }) => {
  await guestOnboarded(page);
  await fakeSignedIn(page, 0);
  await expect(page.locator("#tutbanSlot .tutban")).toBeVisible();
  expect(await before(page, "#listChrome", "#tutbanSlot")).toBe(true);
  expect(await before(page, "#tutbanSlot", "#groups")).toBe(true);

  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsBody .tutban")).toBeVisible();
  await expect(page.locator("#agentsBody .tutban").evaluate(e => e.previousElementSibling.textContent.trim())).resolves.toMatch(/^Built from your \d+ verdicts?$/);
  await page.evaluate(() => closeAgentsScreen());

  await page.locator("#movingBtn").click();
  await expect(page.locator("#movingBody .tutban")).toBeVisible();
  await expect(page.locator("#movingBody .tutban").evaluate(e => !!e.nextElementSibling && e.nextElementSibling.classList.contains("mvwindows"))).resolves.toBe(true);
  await page.evaluate(() => closeMovingScreen());

  await page.locator("#findBtn").click();
  await expect(page.locator("#findBody .tutban")).toBeVisible();
  await expect(page.locator("#findBody .tutban").evaluate(e => e.previousElementSibling.matches("h2.osh"))).resolves.toBe(true);
  expect(await before(page, "#findBody .tutban", "#findSearchInput")).toBe(true);
});

test("CAS-1708 E3: reduced motion stops the glow", async ({ page }) => {
  await guestOnboarded(page);
  await fakeSignedIn(page, 0);
  const ban = page.locator("#tutbanSlot .tutban");
  await expect(ban).toBeVisible();
  expect(await ban.evaluate(e => getComputedStyle(e).animationIterationCount)).toBe("3");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await ban.evaluate(e => getComputedStyle(e).animationName)).toBe("none");
});

test("CAS-1708 E4: first 3 visits per screen; 10 minutes away is not a new visit; ✕ hides for the visit and counts; counted per screen", async ({ page }) => {
  await guestOnboarded(page);
  await fakeSignedIn(page, 0);
  const ban = page.locator("#tutbanSlot .tutban");
  await expect(ban).toBeVisible();
  await ban.locator(".tutbanx").click();
  await expect(ban).toHaveCount(0);
  await awayFor(page, 10);
  await expect(ban).toHaveCount(0);                                   // same visit: ✕ holds
  expect(await page.evaluate(() => tutSeenMap.watch.shown)).toBe(1);   // the dismissed visit counted once
  expect(await page.evaluate(() => tutSeenMap.watch.dismissed)).toBe(1);
  for(const visit of [2, 3]){
    await awayFor(page, 31);
    await expect(ban, `visit ${visit}`).toBeVisible();
  }
  // Taste has its own count, untouched by Watch's three.
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsBody .tutban")).toBeVisible();
  expect(await page.evaluate(() => tutSeenMap.agent.shown)).toBe(1);
  await page.evaluate(() => closeAgentsScreen());
  await awayFor(page, 31);
  await expect(page.locator("#groups .card").first()).toBeVisible();
  await expect(ban, "Watch visit 4").toHaveCount(0);
});

test("CAS-1708 E5: View tutorial starts that screen's tour and the banner never returns", async ({ page }) => {
  await guestOnboarded(page);
  await fakeSignedIn(page, 0);
  await page.locator("#agentsBtn").click();
  await page.locator("#agentsBody .tutban .tutbango").click();
  await expect(page.locator("#tutScrim")).toHaveClass(/open/);
  await page.evaluate(() => endTutorial(true));
  await awayFor(page, 31);
  await page.evaluate(() => { if($("agentsScreen").classList.contains("open")) closeAgentsScreen(); });
  await page.locator("#agentsBtn").click();
  await expect(page.locator("#agentsBody .oarow").first()).toBeVisible();
  await expect(page.locator("#agentsBody .tutban")).toHaveCount(0);
});
