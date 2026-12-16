// CAS-2204: the landing preview is the REAL Watch top and cards (saved markup), dimmed and inert, with the member's
// own score; a v1 snapshot paints nothing; the live render replaces it without a layout jump.
// Step 1 captures a snapshot from a real render (landingSnapshotCapture), step 2 seeds it as a signed-in member's
// view.landing_snapshot with the catalogue held.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const HOST = "https://cas2204-project.supabase.test";
const STORAGE_KEY = "sb-cas2204-project-auth-token";
const FAKE_SUPABASE = `
  function chain(){ return new Proxy(() => {}, { get: (_t, p) => p === "then" ? (r) => r({ data: [], error: null }) : () => chain(), apply: () => chain() }); }
  window.supabase = { createClient(){ return {
    auth: { getSession: () => new Promise(() => {}), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
      signInWithPassword: async () => ({ data: {}, error: null }), signUp: async () => ({ data: {}, error: null }), signOut: async () => ({ error: null }) },
    from: () => chain(), rpc: async () => ({ data: null, error: null }),
  }; } };
`;

async function captureRealSnapshot(browser){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await guestOnboarded(page);   // a bare onboarded guest has no agent, so no cards; walk the real onboarding like CAS-2208
  await page.waitForFunction(() => typeof landingSnapshotCapture === "function" && !!document.querySelector("#groups .group .list .card"), null, { timeout: 60_000 });
  const out = await page.evaluate(() => {
    const snap = landingSnapshotCapture();
    return { snap, cascades: JSON.stringify(cascades), cardTop: Math.round(document.querySelector("#groups .card").getBoundingClientRect().top), hasQpub: !!(snap && /qpub/.test(snap.html.list)) };
  });
  await ctx.close();
  return out;
}

async function bootWithSnapshot(page, snapshot, holdCatalogue){
  await page.route("**/config.js", route => route.fulfill({ contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "${HOST}", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };` }));
  await page.route("**/supabase-js.js", route => route.fulfill({ contentType: "application/javascript", body: FAKE_SUPABASE }));
  await page.route(`${HOST}/rest/v1/user_prefs*`, route => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify([{ view: { landing_snapshot: snapshot } }]) }));
  await page.route(`${HOST}/**`, route => route.request().url().includes("/rest/v1/user_prefs") ? route.fallback()
    : route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  let release;
  const gate = new Promise(r => { release = r; });
  await page.route(/\/catalogue\/catalogue\.[^/]+\.json$/, async route => { if(holdCatalogue) await gate; await route.continue(); });
  await page.addInitScript(key => {
    try{
      localStorage.setItem("cascade_onboarded", "1");
      localStorage.setItem(key, JSON.stringify({ access_token: "fake", refresh_token: "fake-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "u1" } }));
    }catch(e){}
  }, STORAGE_KEY);
  await page.goto("/index.html", { waitUntil: "commit" });
  return release;
}

test("CAS-2204: the preview is the real top and cards, dimmed, inert, no Public score; hand-over has no layout jump", async ({ page, browser }) => {
  const real = await captureRealSnapshot(browser);
  expect(real.snap, "a snapshot was captured from a real render").toBeTruthy();
  expect(real.snap.v).toBe(2);
  expect(real.hasQpub, "the real card markup carries no Public score").toBe(false);
  const release = await bootWithSnapshot(page, real.snap, true);
  const view = page.locator("#groups .snapview");
  await expect(view).toHaveCount(1, { timeout: 5000 });
  await expect(view).toHaveAttribute("inert", "");
  await expect(view).toHaveAttribute("aria-busy", "true");
  await expect(view.locator(".card").first()).toBeVisible();
  await expect(page.locator("#watchTop.snaptop .moodrow")).toHaveCount(1);
  await expect(page.locator("#watchTop.snaptop .stgroups")).toHaveCount(1);
  await expect(page.locator(".snapview .qpub")).toHaveCount(0);
  const opacity = await view.locator(".card").first().evaluate(el => parseFloat(getComputedStyle(el).opacity));
  expect(opacity).toBeGreaterThan(0.5); expect(opacity).toBeLessThan(0.6);
  const previewTop = await view.locator(".card").first().evaluate(el => Math.round(el.getBoundingClientRect().top));
  // nothing is clickable: a tap does nothing
  await view.locator(".card").first().click({ force: true, trial: false }).catch(() => {});
  await expect(page.locator(".card.open, .card.expanded, #filmSheet.open")).toHaveCount(0);
  await expect(view).toHaveCount(1);
  // release the catalogue: the live render replaces the preview in the same place
  release();
  await page.waitForFunction(() => typeof MOVIES !== "undefined" && Array.isArray(MOVIES) && MOVIES.length > 0, null, { timeout: 60_000 });
  await page.evaluate(cj => { cascades.splice(0, cascades.length, ...JSON.parse(cj)); cascadesReady = true; render(); }, real.cascades);   // the held fake account has no agent of its own; give it the guest's
  await expect(page.locator("#groups .snapview")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("#watchTop.snaptop")).toHaveCount(0);
  const liveTop = await page.locator("#groups .card").first().evaluate(el => Math.round(el.getBoundingClientRect().top));
  expect(Math.abs(liveTop - previewTop), `preview card top ${previewTop} vs live ${liveTop}`).toBeLessThanOrEqual(4);
  expect(Math.abs(liveTop - real.cardTop)).toBeLessThanOrEqual(4);
});

test("CAS-2204 AC3: a v1 snapshot paints nothing", async ({ page }) => {
  const v1 = { v: 1, mood: "releases", tab: "stream", counts: [{ key: "stream", label: "Stream", dot: "included_streaming", n: 3, on: true }],
    films: [{ tmdb_id: 1, title: "Old Snap", year: "2026", poster: null, score: 70, status: "included_streaming", statusLabel: "Streaming", svc: "Netflix" }] };
  await bootWithSnapshot(page, v1, true);
  await page.waitForTimeout(2500);
  await expect(page.locator("#groups .snapview, #groups .snapcard, #watchTop.snaptop")).toHaveCount(0);
  expect(await page.evaluate(() => window.__tSnapshot)).toBeNull();
});
