// CAS-2157: no services picked -> 0 matches -> no "0 films" line and no empty poster fan on done + membership.
import { test, expect } from "@playwright/test";
import { freshApp, answerWho, finishFlow } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function toWelcome(page){
  await freshApp(page);
  await page.waitForFunction(() => document.querySelector("#splashCta"));
  await page.locator("#splashCta").click();
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");
}

test("CAS-2157 AC1: no services picked shows no count line and no fan on either screen", async ({ page }) => {
  await toWelcome(page);
  await page.locator("#oafCta").click();
  await answerWho(page);
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafSvcStores")).toBeVisible();
  await page.evaluate(() => { prefs.sub = new Set(); prefs.store = new Set(); });
  const doneCount = await finishFlow(page);
  expect(doneCount).toBe(0);
  await expect(page.locator("#oafDoneCount")).toHaveCount(0);
  await expect(page.locator("#oafInner .oafdposters")).toHaveCount(0);
  await expect(page.locator("#membFound")).toHaveCount(0);
  await expect(page.locator("#membScreen .oafdposters")).toHaveCount(0);
  expect(await page.locator("#membScreen").innerText()).not.toContain("0 movies");
});

// CAS-2170: the heading block keeps a clear gap under the sub line when the count line and fan are left out.
test("CAS-2170 AC1: 0 matches leaves at least 16px between the sub line and the lists heading", async ({ page }) => {
  await toWelcome(page);
  await page.locator("#oafCta").click();
  await answerWho(page);
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafSvcStores")).toBeVisible();
  await page.evaluate(() => { prefs.sub = new Set(); prefs.store = new Set(); });
  for(let i = 0; i < 20 && await page.evaluate(() => oafStep !== "done"); i++){
    if(await page.evaluate(() => oafStep === "favourites" && oafFavCount() === 0)) await page.locator("#oafFavGrid .favcell .favtoggle").first().click();
    else if(await page.evaluate(() => oafStep === "topSvc")) await page.locator("#oafTopSvcOpts .chip").first().click();
    await page.locator("#oafCta").click();
    await page.waitForTimeout(120);
    await page.waitForFunction(() => { const s = document.getElementById("oafScreen"); return !s || !s.hasAttribute("data-busy"); });
  }
  await expect(page.locator("#oafInner .oafdmoods .oafdtoldh")).toBeVisible();
  const gap = await page.evaluate(() => {
    const a = document.querySelector("#oafInner .oafdsub").getBoundingClientRect();
    const b = document.querySelector("#oafInner .oafdmoods .oafdtoldh").getBoundingClientRect();
    return b.top - a.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(16);
});
