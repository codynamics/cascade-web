// CAS-2066: one name ("movie search engine") on landing/welcome, poster fans on welcome and membership, and a
// film count limited to the person's own services.
import { test, expect } from "@playwright/test";
import { freshApp, answerWho, finishFlow } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function toWelcome(page){
  await freshApp(page);
  await page.waitForFunction(() => document.querySelector("#splashCta"));
  await page.locator("#splashCta").click();
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");
}

test("CAS-2066 AC2a/b: landing says Your movie search engine, with exactly three chips", async ({ page }) => {
  await freshApp(page);
  const splash = page.locator("#splash");
  await expect(splash).toContainText("Your movie search engine");
  expect(await splash.innerText()).not.toContain("movie-watching agent");
  const chips = (await page.locator("#splash .splashpill").allInnerTexts()).map(t => t.trim());
  expect(chips).toEqual(["In cinemas", "To rent", "Streaming"]);
});

test("CAS-2066 AC2c: welcome step has the new heading and a fan of exactly 5 posters", async ({ page }) => {
  await toWelcome(page);
  const text = await page.locator("#oafInner").innerText();
  expect(text).not.toContain("movie-watching engine");
  await expect(page.locator("#oafInner .oafwfan .oafdposter")).toHaveCount(5);
  await expect(page.locator("#oafInner .oafwfan .oafdmore")).toHaveCount(0);
});

test("CAS-2066 AC2d: membership shows 5 posters and a count equal to the done step's", async ({ page }) => {
  await toWelcome(page);
  await page.locator("#oafCta").click();
  await answerWho(page);
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafSvcStores")).toBeVisible();
  await page.evaluate(() => { prefs.sub = new Set(SUB_SERVICES); prefs.store = new Set(STORE_SERVICES); });
  const doneCount = await finishFlow(page);
  expect(doneCount).toBeGreaterThan(0);
  await expect(page.locator("#membScreen .oafdposter")).toHaveCount(5);
  const shown = await page.locator("#membFound b").innerText();
  expect(Number(shown.replace(/\D/g, ""))).toBe(doneCount);
});

test("CAS-2066 AC2e: the count follows the chosen services, not just the genres", async ({ page }) => {
  await toWelcome(page);
  const r = await page.evaluate(() => {
    const draft = () => oneAgentBuildDraft();
    ["Action", "Science Fiction"].forEach(g => { if(oafState.favs) oafState.favs[g] = "fav"; });
    prefs.sub = new Set(["Netflix"]); prefs.store = new Set();
    const netflixOnly = oafDraftMatches(draft()).length;
    prefs.sub = new Set(SUB_SERVICES); prefs.store = new Set(STORE_SERVICES);
    const everything = oafDraftMatches(draft()).length;
    const c = { v: 2, styles: draft().styles, combo: {}, myServices: false, excludeWatched: false };
    const genreOnly = MOVIES.filter(m => { try{ return matchesCriteriaOneAgent(m, c, true); }catch(e){ return false; } }).length;
    return { netflixOnly, everything, genreOnly };
  });
  expect(r.netflixOnly).toBeGreaterThan(0);
  expect(r.netflixOnly).toBeLessThan(r.everything);
  expect(r.netflixOnly).toBeLessThan(r.genreOnly);
});
