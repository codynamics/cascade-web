// CAS-2366: Releases · Shows stays chosen for 60 seconds (the browser test CAS-2364 left out).
// CAS-2364: the periodic saved-view adoption (prefsPollTick, every 30s) read the built-in Shows feed, which is never
// in watchMoods, as a deleted list and reset the selection to the first list (Movies) about 15-30s after Shows was
// chosen. Fake-network sign-in, same technique as CAS-2159 (Train Cascade is the same kind of built-in feed).
// The page clock is installed before the app loads, so the 60 seconds is fast-forwarded and the gate is not slowed.
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const SEEDED_CASCADE = { id: "2366aaaa-0000-4000-8000-000000000001", user_id: "cas2366-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const MOODS = [mk("releases", "Cinema releases"), { ...mk("me", "Me"), styles: ["Action", "Drama", "Comedy"] }];
const VIEW = { moods: MOODS, mood: "releases" };

const SUPABASE_SCRIPT = `
  const SEEDED_CASCADE = ${JSON.stringify(SEEDED_CASCADE)};
  const PREFS_ROW = { user_id: "cas2366-user", view: ${JSON.stringify(VIEW)} };
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(resolve => { window.__cas2366ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2366-user", email: "cas2366@example.com" }, access_token: "fake" } } }); }),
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

test("CAS-2366: Releases · Shows is still chosen, and still lists shows, 60 seconds after it is tapped", async ({ page }) => {
  await page.clock.install();   // before the app loads, so its 30s saved-view poll runs on the page clock
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2366ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  // The shows flag arrives the way checkBuildGate delivers it: app_config.shows_enabled -> applyShowsFlag(true).
  await page.evaluate(() => applyShowsFlag(true));
  await page.waitForFunction(() => SHOWS_ENABLED === true && SHOWS.length > 0, null, { timeout: 30_000 });
  await page.waitForFunction(() => !!document.querySelector('.moodchip[data-mood="releases_shows"]'), null, { timeout: 30_000 });

  const showsChip = page.locator('.moodchip[data-mood="releases_shows"]');
  await showsChip.click();
  await expect(showsChip).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => watchMoodSel)).toBe("releases_shows");
  // CAS-2383: Shows honours My services (CAS-2379), so the card count legitimately changes when the first 30s prefs
  // poll lands. Do not pin an exact count across the poll; assert the list is still shows, and still non-empty.
  expect(await page.locator("#groups .card.show").count()).toBeGreaterThan(0);

  // 60 seconds on the page clock, in 5s steps so the 30s poll (prefsPollTick) fires twice with real timers between.
  for(let i = 0; i < 12; i++){
    await page.clock.runFor(5_000);
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => window.CascadePersistence.prefsPollTick());   // and once more, directly
  await page.waitForTimeout(1500);

  expect(await page.evaluate(() => watchMoodSel)).toBe("releases_shows");
  await expect(page.locator('.moodchip[data-mood="releases_shows"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.moodchip[data-mood="releases"]')).toHaveAttribute("aria-pressed", "false");
  expect(await page.locator("#groups .card:not(.show)").count()).toBe(0);
  expect(await page.locator("#groups .card.show").count()).toBeGreaterThan(0);
});
