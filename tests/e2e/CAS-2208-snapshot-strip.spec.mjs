// CAS-2208: the landing snapshot reserves the Cascade line's height (text-free, hidden) when the strip was showing at
// save time, and leaves no gap when it was not showing or was dismissed. Same two-step shape as CAS-2204: capture a
// snapshot from a real render in each state, then boot a signed-in member with that snapshot while the catalogue is held,
// and compare the preview's tops with the settled live app.
import { test, expect } from "@playwright/test";
import { guestOnboarded } from "./helpers.mjs";

test.use({ viewport: { width: 390, height: 844 } });

const HOST = "https://cas2208-project.supabase.test";
const STORAGE_KEY = "sb-cas2208-project-auth-token";
const FAKE_SUPABASE = `
  function chain(){ return new Proxy(() => {}, { get: (_t, p) => p === "then" ? (r) => r({ data: [], error: null }) : () => chain(), apply: () => chain() }); }
  window.supabase = { createClient(){ return {
    auth: { getSession: () => new Promise(() => {}), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
      signInWithPassword: async () => ({ data: {}, error: null }), signUp: async () => ({ data: {}, error: null }), signOut: async () => ({ error: null }) },
    from: () => chain(), rpc: async () => ({ data: null, error: null }),
  }; } };
`;
// CAS-2243: no suggestions any more, so the strip shows only in its Train Cascade state ("train"); "none" hides it by making Train unavailable.
const STUB_STATE = state => {
  if (state === "none") window.trainAvailable = () => false;   // CAS-2213: the strip's "Train Cascade" state would otherwise show in "none" too
};

async function capture(browser, state) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await guestOnboarded(page);
  await page.waitForFunction(() => typeof landingSnapshotCapture === "function" && !!document.querySelector("#groups .group .list .card"), null, { timeout: 60_000 });
  const snap = await page.evaluate(([state, stub]) => {
    new Function("state", "(" + stub + ")(state)")(state);
    cascadeLineHidden = ""; window.CascadePersistence.pushViewField = () => {};
    render();
    if (state === "dismissed") document.querySelector("#cascadeLine .clx").click();
    return { snap: landingSnapshotCapture(), cascades: JSON.stringify(cascades) };
  }, [state, STUB_STATE.toString()]);
  await ctx.close();
  return snap;
}

async function settle(page, snapshot, state, cascadesJson) {
  await page.route("**/config.js", route => route.fulfill({ contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "${HOST}", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };` }));
  await page.route("**/supabase-js.js", route => route.fulfill({ contentType: "application/javascript", body: FAKE_SUPABASE }));
  await page.route(`${HOST}/rest/v1/user_prefs*`, route => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify([{ view: { landing_snapshot: snapshot } }]) }));
  await page.route(`${HOST}/**`, route => route.request().url().includes("/rest/v1/user_prefs") ? route.fallback()
    : route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  let release;
  const gate = new Promise(r => { release = r; });
  await page.route(/\/catalogue\/catalogue\.[^/]+\.json$/, async route => { await gate; await route.continue(); });
  await page.addInitScript(key => {
    try {
      localStorage.setItem("cascade_onboarded", "1");
      localStorage.setItem(key, JSON.stringify({ access_token: "fake", refresh_token: "fake-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "u1" } }));
    } catch (e) {}
  }, STORAGE_KEY);
  await page.goto("/index.html", { waitUntil: "commit" });
  const view = page.locator("#groups .snapview");
  await expect(view).toHaveCount(1, { timeout: 5000 });
  const tops = () => page.evaluate(() => {
    const t = s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top) : null; };
    return { stage: t("#watchTop .stgroups"), card: t("#groups .card") };
  });
  // CAS-2276: record 'before' only once the page's fonts have loaded and two readings in a row agree, so a late font swap
  // is not counted as a hand-over jump. The 1px limit below is unchanged.
  await page.evaluate(() => document.fonts.ready);
  let before = await tops();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const next = await tops();
    const same = next.stage === before.stage && next.card === before.card;
    before = next;
    if (same) break;
  }
  release();
  await page.waitForFunction(() => typeof MOVIES !== "undefined" && Array.isArray(MOVIES) && MOVIES.length > 0, null, { timeout: 60_000 });
  await page.evaluate(([state, stub, cj]) => {
    new Function("state", "(" + stub + ")(state)")(state);
    cascades.splice(0, cascades.length, ...JSON.parse(cj));   // CAS-2213: the held fake account has no agent of its own; give it the guest's, so the list has films
    cascadesReady = true; cascadeLineHidden = state === "dismissed" ? cascadeLineState().sig : "";
    render();
  }, [state, STUB_STATE.toString(), cascadesJson]);
  await expect(page.locator("#groups .snapview")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("#watchTop.snaptop")).toHaveCount(0);
  return { before, after: await tops(), live: await page.locator("#cascadeLine").count() };
}

for (const state of ["train", "none", "dismissed"]) {
  test(`CAS-2208 (${state}): stage panel and first film row move by no more than 1px at hand-over`, async ({ page, browser }) => {
    const real = await capture(browser, state);
    expect(real.snap, "a snapshot was captured").toBeTruthy();
    expect(real.snap.html.top, "the strip's text stays out of the snapshot").not.toMatch(/Review in Taste|Suggestions in|Train Cascade ›/);
    expect(/clph/.test(real.snap.html.top), "placeholder only when the strip was showing").toBe(state === "train");
    const r = await settle(page, real.snap, state, real.cascades);
    expect(r.live).toBe(state === "train" ? 1 : 0);
    expect(Math.abs(r.after.stage - r.before.stage), `stage ${r.before.stage} -> ${r.after.stage}`).toBeLessThanOrEqual(1);
    expect(Math.abs(r.after.card - r.before.card), `card ${r.before.card} -> ${r.after.card}`).toBeLessThanOrEqual(1);
  });
}
