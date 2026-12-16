// CAS-2020: on a signed-in open the server's landing snapshot (account view.landing_snapshot) paints the top 5
// cards and the stage counts BEFORE the catalogue arrives, and the device keeps no copy of it.
// The fake supabase-js leaves getSession() pending, so the live list never replaces the snapshot here.
import { test, expect } from "@playwright/test";

const HOST = "https://cas2020-project.supabase.test";
const STORAGE_KEY = "sb-cas2020-project-auth-token";
// CAS-2204: v2 snapshot — saved markup of the real Watch top and the first group with its first 5 cards.
const CARDS = [1, 2, 3, 4, 5].map(n => `<div class="card"><div class="cbody"><div class="ctop hasmatch"><div class="title"><span class="titletext">Snapfilm Number ${n}</span></div></div></div></div>`).join("");
const SNAPSHOT = { v: 2, at: "2026-12-16T00:00:00.000Z", html: {
  top: `<div class="moodrow" role="group"><button type="button" class="moodchip on">Me</button></div><div class="stgroups"><div class="stgrp"><div class="stsegs">` +
    `<button type="button" class="stagestop"><span class="stagename">Now showing</span><span class="stagecount">12</span></button>` +
    `<button type="button" class="stagestop on" data-stage="stream"><span class="stagename">Stream</span><span class="stagecount">345</span></button></div></div></div>`,
  list: `<div class="group" data-g="included_streaming"><div class="grouphead"><span class="gcount">5</span></div><div class="list">${CARDS}</div></div>` } };

const FAKE_SUPABASE = `
  function chain(){ return new Proxy(() => {}, { get: (_t, p) => p === "then" ? (r) => r({ data: [], error: null }) : () => chain(), apply: () => chain() }); }
  window.supabase = { createClient(){ return {
    auth: { getSession: () => new Promise(() => {}), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
      signInWithPassword: async () => ({ data: {}, error: null }), signUp: async () => ({ data: {}, error: null }), signOut: async () => ({ error: null }) },
    from: () => chain(), rpc: async () => ({ data: null, error: null }),
  }; } };
`;

test("CAS-2020: 5 snapshot cards paint before a 3 s-late catalogue; nothing of the account is kept on the device", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/config.js", route => route.fulfill({ contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "${HOST}", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };` }));
  await page.route("**/supabase-js.js", route => route.fulfill({ contentType: "application/javascript", body: FAKE_SUPABASE }));
  await page.route(`${HOST}/rest/v1/user_prefs*`, route => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify([{ view: { landing_snapshot: SNAPSHOT } }]) }));
  await page.route(`${HOST}/**`, route => route.request().url().includes("/rest/v1/user_prefs") ? route.fallback()
    : route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  let catalogueAt = null;
  await page.route(/\/catalogue\/catalogue\.[^/]+\.json$/, async route => {
    await new Promise(r => setTimeout(r, 3000));
    catalogueAt = Date.now();
    await route.continue();
  });
  await page.addInitScript(key => {
    try{
      localStorage.setItem("cascade_onboarded", "1");
      localStorage.setItem(key, JSON.stringify({ access_token: "fake", refresh_token: "fake-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "u1" } }));
    }catch(e){}
  }, STORAGE_KEY);
  await page.goto("/index.html", { waitUntil: "commit" });
  await expect(page.locator("#groups .snapview .card")).toHaveCount(5, { timeout: 2500 });
  expect(catalogueAt, "the snapshot cards were visible before the catalogue response").toBeNull();
  await expect(page.locator("#watchTop .stagestop")).toHaveCount(2);
  await expect(page.locator("#watchTop .stagestop.on .stagecount")).toHaveText("345");
  await page.waitForFunction(() => typeof MOVIES !== "undefined" && Array.isArray(MOVIES) && MOVIES.length > 0, null, { timeout: 30_000 });
  const t = await page.evaluate(() => window.__tSnapshot);
  expect(t, "t_snapshot recorded").toBeGreaterThan(0);
  const kept = await page.evaluate(async () => {
    const out = { ls: [], idb: [], caches: [] };
    for(let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); if((localStorage.getItem(k) || "").includes("Snapfilm") || k.includes("snapshot")) out.ls.push(k); }
    if(indexedDB.databases) out.idb = (await indexedDB.databases()).map(d => d.name);
    out.caches = await caches.keys();
    return out;
  });
  expect(kept.ls, "no snapshot in localStorage").toEqual([]);
  expect(kept.idb, "no IndexedDB database").toEqual([]);
  expect(kept.caches, "no Cache Storage").toEqual([]);
});
