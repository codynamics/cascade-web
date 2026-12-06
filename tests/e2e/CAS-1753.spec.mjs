// CAS-1753: no animation frame, from navigation start, may show the main nav before boot has chosen the destination.
import { test, expect } from "@playwright/test";

const HOST = "https://cas1753-project.supabase.test";
const STORAGE_KEY = "sb-cas1753-project-auth-token";

const FAKE_SUPABASE = `
  function chain(){
    return new Proxy(() => {}, {
      get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: [], error: null }) : () => chain(),
      apply: () => chain(),
    });
  }
  window.supabase = { createClient(){
    return {
      auth: {
        getSession: () => new Promise(() => {}),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
        signInWithPassword: async () => ({ data: {}, error: null }),
        signUp: async () => ({ data: {}, error: null }),
        signOut: async () => ({ error: null }),
      },
      from: () => chain(),
      rpc: async () => ({ data: null, error: null }),
    };
  } };
`;


async function load(page, { session, onboarded }){
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "${HOST}", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({ contentType: "application/javascript", body: FAKE_SUPABASE }));
  await page.route(`${HOST}/**`, route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.addInitScript(([key, withSession, isOnboarded]) => {
    try{
      if(isOnboarded) localStorage.setItem("cascade_onboarded", "1");
      if(withSession) localStorage.setItem(key, JSON.stringify({ access_token: "fake", refresh_token: "fake-refresh", user: { id: "u1" } }));
    }catch(e){}
    // Every frame from navigation start: is the main nav (#navMenuBtn) painted (box > 0px, opaque, not hidden)?
    window.__cas1753 = { frames: 0, navFrames: 0, splashSeen: false };
    const tick = () => {
      window.__cas1753.frames++;
      const n = document.getElementById("navMenuBtn");
      if(n){
        const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
        if(r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0){
          // Painted means actually seen: the splash / onboarding layers are opaque and sit above the shell, so a
          // frame where one of them covers the nav's centre shows no nav (WebKit reveals the shell and opens the
          // splash in the same frame, which computed style alone cannot tell apart from a flash).
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if(top && (top === n || n.contains(top) || (top.closest && top.closest(".phone")))) window.__cas1753.navFrames++;
        }
      }
      const s = document.getElementById("splash");
      if(s && s.classList.contains("open")) window.__cas1753.splashSeen = true;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [STORAGE_KEY, session, onboarded]);
  // 4x CPU throttle where the browser supports it (Chromium only; the WebKit project has no CDP).
  try{ const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }catch(e){}
  await page.goto("/index.html");
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);
}

async function expectNoNavFlash(page){
  await expect.poll(() => page.evaluate(() => window.__cas1753.frames), { timeout: 10_000 }).toBeGreaterThan(2);
  expect(await page.evaluate(() => window.__cas1753.navFrames), "frames where the main nav was painted").toBe(0);
}

test("CAS-1753: signed out, cold load: no frame shows the nav before the splash", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, { session: false, onboarded: true });
  await expect(page.locator("#splash")).toHaveClass(/open/);
  await expectNoNavFlash(page);
});

test("CAS-1753: signed in, onboarding unfinished: no nav frame, then again after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, { session: true, onboarded: false });
  await expect(page.locator("#splash")).toHaveClass(/open/);
  await expectNoNavFlash(page);
  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await expect(page.locator("#splash")).toHaveClass(/open/);
  await expectNoNavFlash(page);
});

test("CAS-1753: signed in and onboarded: the nav appears and the splash never does", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, { session: true, onboarded: true });
  await expect(page.locator("#navMenuBtn")).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/boot/);
  expect(await page.evaluate(() => window.__cas1753.splashSeen)).toBe(false);
});
