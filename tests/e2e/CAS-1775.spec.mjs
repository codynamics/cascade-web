// CAS-1775: the sign-up screen — compact benefits, the offer box, email + button high, code link, legal, Restore.
import { test, expect } from "@playwright/test";
import { freshApp } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function openSignup(page, native){
  await freshApp(page);
  await page.evaluate((native) => {
    window.CascadeAuth = Object.assign(window.CascadeAuth || {}, { enabled: true, status: "signed-out" });
    window.Capacitor.isNativePlatform = () => native;
    if(native){
      window.__redeemCalls = 0;
      window.Capacitor.Plugins.NativePurchases = {
        presentOfferCodeRedeemSheet: () => { window.__redeemCalls++; return Promise.resolve(); },
        addListener: () => Promise.resolve({ remove(){} }),
        getProduct: () => Promise.reject(new Error("no product")),
      };
    }
    openOnbMembership();
  }, native);
  await expect(page.locator("#membScreen.open")).toBeVisible();
}

test("CAS-1775 AC1: web sign-up has three short benefit rows, the offer box, a promo link, no fan or chips, email and button in view", async ({ page }) => {
  await openSignup(page, false);
  const scr = page.locator("#membScreen");
  await expect(scr.locator(".membenefits .mbrow")).toHaveCount(3);
  for(const row of await scr.locator(".membenefits .mbt").all()){
    const lines = await row.evaluate(e => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
    expect(lines).toBeLessThanOrEqual(2);
  }
  await expect(scr.locator(".memboffer")).toBeVisible();
  expect(await scr.locator(".oafdposters").count()).toBe(0);
  expect(await scr.locator(".oafdmood").count()).toBe(0);
  await expect(scr.getByText("Have a promo code?")).toBeVisible();
  for(const loc of ["#membEmail", ".membcta"]){
    const box = await page.locator(loc).boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  }
});

test("CAS-1775 AC2-4: iOS shows the offer code link (not promo), it calls the redeem sheet once, links are not underlined, Restore sits below the legal line", async ({ page }) => {
  await openSignup(page, true);
  const scr = page.locator("#membScreen");
  await expect(scr.getByText("Have an offer code?")).toBeVisible();
  expect(await scr.getByText("Have a promo code?").count()).toBe(0);
  await scr.locator("#membOfferCodeLink").click();
  expect(await page.evaluate(() => window.__redeemCalls)).toBe(1);
  for(const loc of ["#membOfferCodeLink", '#membScreen .pnote button[onclick^="openPrivacy"]', "#membScreen .pnote a.linkbtn"]){
    expect(await page.locator(loc).evaluate(e => getComputedStyle(e).textDecorationLine)).toBe("none");
  }
  const code = await page.locator("#membOfferCodeLink").boundingBox();
  const legal = await page.locator("#membLegal .pnote").boundingBox();
  const restore = await page.locator("#membRestoreBtn").boundingBox();
  expect(legal.y - (code.y + code.height)).toBeGreaterThanOrEqual(20);
  expect(restore.y - (legal.y + legal.height)).toBeGreaterThanOrEqual(14);
});
