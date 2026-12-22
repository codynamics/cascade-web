// CAS-1070 / CAS-1170: App Store requires a privacy policy link reachable inside the app, and a support
// link. CAS-1170 moved the policy itself in-app (#privacyScreen, in Cascade's own look) instead of linking
// out to the company site — these specs cover both surfaces: the About screen (Menu → About) and the
// account sign-up email step on #membScreen (shown when membNeedsEmail() is true — a configured,
// signed-out build).
import { test, expect } from "@playwright/test";
import { toShortlist, finishFlow, toListing, withActiveMember } from "./helpers.mjs";

const SUPPORT_URL = "https://www.codynamics.com.au/support";

test("About screen (Menu → About): Privacy policy opens #privacyScreen in-app, Back returns to About (CAS-1170 AC5)", async ({ page }) => {
  await toShortlist(page, "cinema");
  await finishFlow(page);
  await toListing(page);

  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "About" }).click();
  await expect(page.locator("#aboutScreen.open")).toBeVisible();

  const support = page.locator("#aboutScreen a", { hasText: "Support" });
  await expect(support).toBeVisible();
  await expect(support).toHaveAttribute("href", SUPPORT_URL);

  await page.locator("#aboutScreen button", { hasText: "Privacy policy" }).click();
  await expect(page.locator("#privacyScreen.open")).toBeVisible();
  const onTop = await page.evaluate(() => {
    const r = document.getElementById("privacyScreen").getBoundingClientRect();
    const el = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return !!(el && el.closest("#privacyScreen"));
  });
  expect(onTop).toBe(true);

  await page.locator("#privacyScreen .osback").click();
  await expect(page.locator("#privacyScreen.open")).toHaveCount(0);
  await expect(page.locator("#aboutScreen.open")).toBeVisible();
});

// Reuses the CAS-913/smoke.spec.mjs technique for a configured-but-signed-out device: a REAL (fake)
// Supabase config from page load, not freshApp's guest-mode 404, so membNeedsEmail() is true and
// #membScreen's email step actually renders. Reached directly via ?step=membership (same preview entry
// CAS-1069's own standalone-preview test uses) rather than walking the full onboarding flow, since this
// only needs the email step's own markup, not a completed roster.
const CAS1070_FAKE_SUPABASE_GLOBAL = `
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
        signInWithOtp: async () => ({ data: {}, error: null }),
        verifyOtp: async () => ({ data: {}, error: null }),
        signOut: async () => ({ error: null }),
      },
      from: () => chain(),
    };
  } };
`;

// CAS-2323: was test.fixme while CAS-1159 (a boot race in the ?step=membership preview) was open. Now on:
// the preview route is tried first with every assertion unchanged. The file is in the test:e2e gate.
test("membScreen email step: Privacy policy opens #privacyScreen in-app and keeps the typed email (CAS-1170 AC4)", async ({ page }) => {
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: withActiveMember(CAS1070_FAKE_SUPABASE_GLOBAL),
  }));
  await page.goto("/index.html?step=membership");
  await page.evaluate(() => { try{ localStorage.clear(); }catch(e){} });
  await page.goto("/index.html?step=membership");
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  // CAS-2326: ?step=membership paints #membScreen while the classic script boots, before the auth module has
  // set window.CascadeAuth, so membNeedsEmail() is false and the screen has no email field (CI run 50918273112).
  // Once auth has answered signed-out, reopen the screen the way the app does for a signed-out device.
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.enabled && window.CascadeAuth.status === "signed-out", null, { timeout: 30_000 });
  await page.evaluate(() => { closeMembership(); openMembership(); });

  await expect(page.locator("#membScreen.open")).toBeVisible();
  await expect(page.locator("#membEmail")).toBeVisible();
  await page.locator("#membEmail").fill("person@example.com");

  await page.locator("#membBody button", { hasText: "Privacy policy" }).click();
  await expect(page.locator("#privacyScreen.open")).toBeVisible();
  const onTop = await page.evaluate(() => {
    const r = document.getElementById("privacyScreen").getBoundingClientRect();
    const el = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return !!(el && el.closest("#privacyScreen"));
  });
  expect(onTop).toBe(true);

  await page.locator("#privacyScreen .osback").click();
  await expect(page.locator("#privacyScreen.open")).toHaveCount(0);
  await expect(page.locator("#membScreen.open")).toBeVisible();
  await expect(page.locator("#membEmail")).toHaveValue("person@example.com");
});
