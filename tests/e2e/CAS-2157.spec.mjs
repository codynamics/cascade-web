// CAS-2157: no services picked -> 0 matches -> no "0 films" line and no empty poster fan on done + membership.
import { test, expect } from "@playwright/test";
import { freshApp, answerWho, finishFlow } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function toWelcome(page){
  await freshApp(page);
  await page.waitForFunction(() => document.querySelector("#splashCta"));
  await page.locator("#splashCta").click();
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your films.");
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
  expect(await page.locator("#membScreen").innerText()).not.toContain("0 films");
});
