// CAS-2167: a screen opened after the sign-in landing was armed (Alerts tapped while the account is still
// loading) stays open and fills in; layers open BEFORE arming are still closed (CAS-2099).
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SEEDED_CASCADE = { id: "2167aaaa-0000-4000-8000-000000000001", user_id: "cas2167-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };

function fakeSupabaseScript(){
  return `
    const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
    function chain(){
      return new Proxy(() => {}, {
        get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
        apply: () => chain(),
      });
    }
    window.supabase = { createClient(){
      return {
        auth: {
          getSession: () => new Promise(resolve => { window.__cas2167ResolveSession = () => resolve({ data: { session: {
            user: { id: "cas2167-user", email: "cas2167@example.com", created_at: new Date().toISOString() }, access_token: "fake" } } }); }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
          signInWithPassword: async () => ({ data: {}, error: null }),
          signUp: async () => ({ data: {}, error: null }),
          signOut: async () => ({ error: null }),
        },
        from: (table) => {
          if(table === "cascades") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [SEEDED_CASCADE], error: null }) }) }),
            upsert: () => chain(), delete: () => chain() };
          return chain();
        },
      };
    } };
  `;
}

async function boot(page){
  await bootAlreadySignedIn(page, {
    supabaseScript: fakeSupabaseScript(),
    resolveFnName: "__cas2167ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.waitForTimeout(2000);
}

test("CAS-2167: Alerts opened after the landing was armed stays open and filled", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { watchLandingYield = false; armSignInLanding(); });
  await page.locator("#movingBtn").click();
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await page.evaluate(() => { applySignInLanding(); render(); });
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await expect(page.locator("#movingWindowName")).toHaveText(/\S/);
});

test("CAS-2167: a layer open before the landing was armed is still closed", async ({ page }) => {
  await boot(page);
  await page.locator("#movingBtn").click();
  await expect(page.locator("#movingScreen")).toHaveClass(/open/);
  await page.evaluate(() => { watchLandingYield = false; armSignInLanding(); applySignInLanding(); render(); });
  await expect(page.locator("#movingScreen")).not.toHaveClass(/open/);
});
