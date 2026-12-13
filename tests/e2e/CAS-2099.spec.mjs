// CAS-2099: sign-out closes every screen layer left open over home, and a fresh sign-in landing closes any
// such layer too, so a new account arrives on Watch â€º Me â€º Streaming with the first-run banner.
// Fake-network sign-in (CAS-1960's technique); the real sign-out chokepoint (signOutReset) and the real
// sign-in landing path (watchLandingPending + applySignInLanding, as the auth-change listener sets them).
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SEEDED_CASCADE = { id: "2099aaaa-0000-4000-8000-000000000001", user_id: "cas2099-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const PREFS_ROW = { user_id: "cas2099-user", view: { moods: [mk("releases", "Cinema releases"), mk("me", "Me"), mk("date", "Date night")], mood: "date" } };

function fakeSupabaseScript(){
  return `
    const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
    const PREFS_ROW = ${JSON.stringify(PREFS_ROW)};
    function chain(){
      return new Proxy(() => {}, {
        get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
        apply: () => chain(),
      });
    }
    window.supabase = { createClient(){
      return {
        auth: {
          getSession: () => new Promise(resolve => { window.__cas2099ResolveSession = () => resolve({ data: { session: {
            user: { id: "cas2099-user", email: "cas2099@example.com", created_at: new Date().toISOString() }, access_token: "fake" } } }); }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
          signInWithPassword: async () => ({ data: {}, error: null }),
          signUp: async () => ({ data: {}, error: null }),
          signOut: async () => ({ error: null }),
        },
        from: (table) => {
          if(table === "cascades") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [SEEDED_CASCADE], error: null }) }) }),
            upsert: () => chain(), delete: () => chain() };
          if(table === "user_prefs") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [PREFS_ROW], error: null }) }),
            range: () => Promise.resolve({ data: [PREFS_ROW], error: null }) }), upsert: () => chain() };
          return chain();
        },
      };
    } };
  `;
}

async function boot(page){
  await bootAlreadySignedIn(page, {
    supabaseScript: fakeSupabaseScript(),
    resolveFnName: "__cas2099ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.waitForTimeout(2000);
}

for(const [name, btn, screen] of [["Taste", "#agentsBtn", "#agentsScreen"], ["Alerts", "#movingBtn", "#movingScreen"]]){
  test(`CAS-2099 ${name} left open: sign-out closes it`, async ({ page }) => {
    await boot(page);
    await page.locator(btn).click();
    await expect(page.locator(screen)).toHaveClass(/open/);
    await page.evaluate(() => window.CascadePersistence.signOutReset());
    await expect(page.locator(screen)).not.toHaveClass(/open/);
  });

  test(`CAS-2099 ${name} left open: a fresh sign-in lands on Watch › Me › Streaming with the banner`, async ({ page }) => {
    await boot(page);
    await page.locator(btn).click();
    await expect(page.locator(screen)).toHaveClass(/open/);
    await page.evaluate(() => { watchLandingPending = true; watchLandingYield = false; watchMoodLanded = false; applySignInLanding(); render(); });
    await expect(page.locator(screen)).not.toHaveClass(/open/);
    await expect(page.getByRole("group", { name: "List" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Me", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => ({ mood: watchMoodSel, stage: watchStageKeyNow() }))).toEqual({ mood: "me", stage: "stream" });
    await expect(page.locator("#tutbanSlot .tutban")).toBeVisible();
  });
}
