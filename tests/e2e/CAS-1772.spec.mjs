// CAS-1772: staging builds show a small fixed STAGING tag (.envtag) on every screen; production renders no element.
import { test, expect } from "@playwright/test";
import { freshApp } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

// freshApp serves no config.js, so the host (localhost) resolves to staging.
async function noOverlap(page){
  const r = await page.evaluate(() => {
    const t = document.querySelector(".envtag").getBoundingClientRect();
    const hits = [];
    for(const el of document.querySelectorAll("button, input, a[href], select, textarea")){
      const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if(b.width < 1 || b.height < 1 || cs.visibility === "hidden" || cs.display === "none") continue;
      if(b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top) hits.push(el.id || el.className || el.tagName);
    }
    return hits;
  });
  expect(r).toEqual([]);
}
const tagOK = async page => { await expect(page.locator(".envtag")).toBeVisible(); await expect(page.locator(".envtag")).toHaveText("STAGING"); await noOverlap(page); };

test("CAS-1772 AC1/AC3: staging shows a non-overlapping STAGING tag on splash, who and the membership sign-up screen", async ({ page }) => {
  await freshApp(page);
  await page.evaluate(() => showSplash());
  await expect(page.locator("#splash")).toHaveClass(/open/);
  await tagOK(page);
  await page.evaluate(() => window.oafOpen());
  await page.locator("#oafCta").click();
  await expect(page.locator("#oafInner .osh")).toHaveText("Who watches movies with you?");
  await tagOK(page);
  await page.evaluate(() => { document.getElementById("membScreen").classList.add("open"); });
  await tagOK(page);
  await page.evaluate(() => { document.getElementById("membScreen").classList.remove("open"); });
  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await tagOK(page);
});

test("CAS-1772 AC2: production config renders no .envtag element", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({ contentType: "application/javascript", body: `window.CASCADE_CONFIG = { ENV: "production" };` }));
  await page.goto("/index.html");
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  expect(await page.locator(".envtag").count()).toBe(0);
});
