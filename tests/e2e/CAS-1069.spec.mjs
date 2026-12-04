// CAS-1168: the membership screen carries the price and free-month copy again (CAS-1069 reversed on this
// screen only, Lee, 3 Oct 2026) but still not the "Prototype" disclaimer. Covers both #membScreen paths:
// the onboarding recap (openOnbMembership, reached via finishFlow) and the standalone preview
// (openMembership, reached via ?step=membership, same entry CAS-909/CAS-910 use for other preview steps).
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing } from "./helpers.mjs";

/** The screen's own rendered text carries the restored price copy and never the "Prototype" disclaimer. */
async function expectPriceCopy(page, { web = false } = {}){
  const text = (await page.locator("#membBody").textContent()) || "";
  // CAS-971: the membership is bought only in the iOS app, so the web screen carries no price and no
  // purchase wording; the fine print points at the iPhone app instead.
  expect(text).not.toContain("Membership is started in the Cascade iPhone app.");   // Lee, 14 Nov: the web line is gone; the offer box carries the terms
  // CAS-1774: the standalone web screen never sells the membership, so its offer box says the web is by promo code
  // (invite) and membership starts in the iPhone app; the free-month line stays on the onboarding recap's sub-line.
  if (web) expect(text).toContain("On the web, Cascade is invite-only: you'll need a promo code.");
  else expect(text).toContain("Your first month is free.");
  expect(text).not.toContain("$4.99");
  expect(text.toLowerCase()).not.toContain("prototype");
}

test("onboarding recap (openOnbMembership): price copy, 'Continue' CTA, and membStart() still lands on the listing (CAS-1168)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);   // lands on #membScreen.open — the onboarding recap

  await expect(page.locator("#membScreen.open")).toBeVisible();
  await expectPriceCopy(page);
  await expect(page.locator(".membcta")).toHaveText("Continue");

  // membStart() behaviour is unchanged: guest mode (config.js 404'd by freshApp) needs no email and
  // proceeds straight through to the listing.
  await toListing(page);
  await expect(page.locator("#groups")).toBeVisible();
});

test("standalone preview (openMembership via ?step=membership): price copy and 'Continue' CTA (CAS-1168)", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({ status: 404, body: "" }));
  await page.goto("/index.html?step=membership");
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));

  await expect(page.locator("#membScreen.open")).toBeVisible();
  await expectPriceCopy(page, { web: true });
  await expect(page.locator(".membcta")).toHaveText("Continue");
});
