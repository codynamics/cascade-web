// CAS-2396: posters stay painted with IntersectionObserver stubbed to never fire (the WebKit failure mode).
import { test, expect } from "@playwright/test";
import { bootAlreadySignedIn } from "./helpers.mjs";

const SEEDED_CASCADE = { id: "2396aaaa-0000-4000-8000-000000000001", user_id: "cas2396-user",
  name: "Existing agent", criteria: { v: 2, styles: {}, combo: {} }, created_at: "2020-01-01T00:00:00.000Z" };
const SUPABASE_SCRIPT = `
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
        getSession: () => new Promise(resolve => { window.__cas2396ResolveSession = () => resolve({ data: { session: {
          user: { id: "cas2396-user", email: "cas2396@example.com" }, access_token: "fake" } } }); }),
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

test("CAS-2396 AC3: no observeLazyPosters(t.content) remains in app_template.html", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
  expect(src.includes("observeLazyPosters(t.content)")).toBe(false);
});

test("CAS-2396 AC2: Watch posters stay set with IntersectionObserver never firing", async ({ page }) => {
  await page.addInitScript(() => {
    window.IntersectionObserver = class { observe(){} unobserve(){} disconnect(){} takeRecords(){ return []; } };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await bootAlreadySignedIn(page, {
    supabaseScript: SUPABASE_SCRIPT,
    resolveFnName: "__cas2396ResolveSession",
    readyFlagExpr: "!!(window.CascadePersistence && window.CascadePersistence.agentFilmsReady === true)",
  });
  await page.waitForSelector("#groups [id^=card-] .poster", { timeout: 30_000 });
  const firstPosters = () => page.evaluate(() => [...document.querySelectorAll("#groups [id^=card-]")].slice(0, 2)
    .map(r => (r.querySelector(".poster") || {}).style && r.querySelector(".poster").style.backgroundImage || ""));
  await expect.poll(async () => (await firstPosters()).every(b => b.includes("url("))).toBe(true);

  // expand the first card (swap path), poster still set
  const id = await page.evaluate(() => Number(document.querySelector("#groups [id^=card-]").id.slice(5)));
  await page.evaluate(i => { stubOpenSet.add(i); swapStubCardRows(i); }, id);
  await expect.poll(async () => (await firstPosters())[0]).toContain("url(");

  // open + close a list sheet
  await page.evaluate(() => { openWatchSheet(); });
  await page.evaluate(() => closeWatchSheet());
  await expect.poll(async () => (await firstPosters()).every(b => b.includes("url("))).toBe(true);

  // the background repaint path
  await page.evaluate(() => reconcilePatchSettledList());
  await expect.poll(async () => (await firstPosters()).every(b => b.includes("url("))).toBe(true);
});
