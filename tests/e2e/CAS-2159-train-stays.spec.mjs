// CAS-2159: Train Cascade (a system list never stored in watchMoods) stays selected across ratings and
// across saved-view re-adoption. Fake-network sign-in, same technique as CAS-1960.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SEEDED_CASCADE = { id: "2159aaaa-0000-4000-8000-000000000001", user_id: "cas2159-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });

function fakeSupabaseScript(view){
  return `
    const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
    const PREFS_ROW = { user_id: "cas2159-user", view: ${JSON.stringify(view)} };
    function chain(){
      return new Proxy(() => {}, {
        get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
        apply: () => chain(),
      });
    }
    window.supabase = { createClient(){
      return {
        auth: {
          getSession: () => new Promise(resolve => { window.__cas2159ResolveSession = () => resolve({ data: { session: {
            user: { id: "cas2159-user", email: "cas2159@example.com" }, access_token: "fake" } } }); }),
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
    resolveFnName: "__cas2159ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.waitForTimeout(3000);
}

const MOODS = [mk("releases", "Cinema releases"), { ...mk("me", "Me"), styles: ["Action", "Drama", "Comedy"] }];

test("CAS-2159 AC1: rating the first Train card three times keeps Train selected", async ({ page }) => {
  await boot(page, { moods: MOODS, mood: "releases" });
  await page.evaluate(() => setWatchMood("train"));
  for (let i = 0; i < 3; i++) {
    await expect(page.locator(".moodchip.on")).toHaveAttribute("data-mood", "train");
    await expect(page.locator("#trainBanner")).toBeVisible();
    await page.evaluate(() => {
      const id = trainState().items[0].film.tmdb_id;
      watched.add(id); setOpinion(id, "enjoyed");
      _oneAgentProfileCache = null; _tasteProfileCache = null;
      render();
    });
    await page.waitForTimeout(500);
    await expect(page.locator(".moodchip.on")).toHaveAttribute("data-mood", "train");
    await expect(page.locator("#trainBanner")).toBeVisible();
  }
});

test("CAS-2159 AC2: re-adopting the saved view with Train selected leaves the selection on Train", async ({ page }) => {
  await boot(page, { moods: MOODS, mood: "releases" });
  await page.evaluate(() => setWatchMood("train"));
  await page.evaluate(() => window.CascadePersistence.prefsPollTick());
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => watchMoodSel)).toBe("train");
  await expect(page.locator(".moodchip.on")).toHaveAttribute("data-mood", "train");
});
