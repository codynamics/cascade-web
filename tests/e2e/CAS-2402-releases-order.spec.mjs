// CAS-2402: Releases box sits between My lists and Training; its chips read All Movies / All Shows.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED = { id: "2402aaaa-0000-4000-8000-000000000001", user_id: "cas2402-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const mk = (id, name) => ({ v2: true, id, name, show: "40", ages: [], watched: true, styles: [] });
const VIEW = { moods: [mk("releases", "Cinema releases"), { ...mk("me", "Me"), styles: ["Action"] }], mood: "me" };
const SUPABASE_SCRIPT = `
  function chain(){ return new Proxy(() => {}, { get: (_t, p) => p === "then" ? (r) => r({ data: [], error: null }) : () => chain(), apply: () => chain() }); }
  const ROW = { user_id: "cas2402-user", view: ${JSON.stringify(VIEW)} };
  window.supabase = { createClient(){ return {
    auth: { getSession: () => new Promise(res => { window.__cas2402ResolveSession = () => res({ data: { session: { user: { id: "cas2402-user", email: "a@example.com" }, access_token: "fake" } } }); }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }), signInWithPassword: async () => ({ data: {}, error: null }),
      signUp: async () => ({ data: {}, error: null }), signOut: async () => ({ error: null }) },
    from: (t) => {
      if(t === "cascades") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [${JSON.stringify(SEEDED)}], error: null }) }) }), upsert: () => chain(), delete: () => chain() };
      if(t === "user_prefs") return { select: () => ({ order: () => ({ range: () => Promise.resolve({ data: [ROW], error: null }) }), range: () => Promise.resolve({ data: [ROW], error: null }) }), upsert: () => chain() };
      return chain();
    } }; } };
`;
async function boot(page){
  await page.setViewportSize({ width: 390, height: 844 });
  await bootAlreadySignedIn(page, { supabaseScript: SUPABASE_SCRIPT, resolveFnName: "__cas2402ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)" });
  await page.evaluate(() => { applyShowsFlag(true); window.trainAvailable = () => true; render(); });
  await page.waitForSelector("#watchTop .lbxrow .lbox.ltrain", { timeout: 30_000 });
}

test("CAS-2402 AC1: box order and chip labels", async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => ({
    labels: [...document.querySelectorAll("#watchTop .lbox")].map(b => b.querySelector(".stgrplbl").textContent),
    chips: [...document.querySelectorAll("#watchTop .lrel .lstop")].map(c => c.textContent.trim()) }));
  expect(r.labels).toEqual(["My lists", "Releases", "Training"]);
  expect(r.chips).toEqual(["All Movies", "All Shows"]);
});

test("CAS-2402 AC2: the All Shows sheet is titled All Shows", async ({ page }) => {
  await boot(page);
  await page.click("#watchTop [data-mood=releases_shows]");
  await page.click("#watchTop [data-mood=releases_shows]");
  await expect(page.locator("#watchSheetTitle")).toHaveText("All Shows");
});

test("CAS-2402 AC3: no old feed names remain in app_template.html", async () => {
  const src = readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
  expect(src).not.toMatch(/Releases (·|\\u00b7) (Movies|Shows)/);
});
