// CAS-1960: a cold open lands on Me › Streaming and the saved view never moves it afterwards.
// Fake-network sign-in (same technique as CAS-886): user_prefs answers a row whose view.mood is "releases" or absent.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SEEDED_CASCADE = { id: "1960aaaa-0000-4000-8000-000000000001", user_id: "cas1960-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });

function fakeSupabaseScript(view){
  return `
    const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
    const PREFS_ROW = { user_id: "cas1960-user", view: ${JSON.stringify(view)} };
    function chain(){
      return new Proxy(() => {}, {
        get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
        apply: () => chain(),
      });
    }
    window.supabase = { createClient(){
      return {
        auth: {
          getSession: () => new Promise(resolve => { window.__cas1960ResolveSession = () => resolve({ data: { session: {
            user: { id: "cas1960-user", email: "cas1960@example.com" }, access_token: "fake" } } }); }),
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

async function boot(page, view){
  await bootAlreadySignedIn(page, {
    supabaseScript: fakeSupabaseScript(view),
    resolveFnName: "__cas1960ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.waitForTimeout(3000);
}
const onScreen = page => page.evaluate(() => ({ mood: watchMoodSel, stage: watchStageKeyNow() }));
const WITH_ME = [mk("releases", "Cinema releases"), mk("me", "Me"), mk("date", "Date night")];
const NO_ME = [mk("releases", "Cinema releases"), mk("date", "Date night")];

test("CAS-1960 a: saved mood 'releases' with a Me list still lands, and stays, on Me › Streaming", async ({ page }) => {
  await boot(page, { moods: WITH_ME, mood: "releases" });
  expect(await onScreen(page)).toEqual({ mood: "me", stage: "stream" });
});

test("CAS-1960 b: no saved mood still lands, and stays, on Me › Streaming", async ({ page }) => {
  await boot(page, { moods: WITH_ME });
  expect(await onScreen(page)).toEqual({ mood: "me", stage: "stream" });
});

test("CAS-1960 c: a deep link to a film still wins over the landing", async ({ page }) => {
  await page.addInitScript(() => { try{ history.replaceState(null, "", "/index.html?film=1"); }catch(e){} });
  await boot(page, { moods: WITH_ME, mood: "releases" });
  expect(await page.evaluate(() => watchLandingYield === false && watchMoodSel)).not.toBe(false);
});

test("CAS-1960 d: an account with no Me list lands on the first list after Cinema releases", async ({ page }) => {
  await boot(page, { moods: NO_ME, mood: "releases" });
  expect((await onScreen(page)).mood).toBe("date");
});
