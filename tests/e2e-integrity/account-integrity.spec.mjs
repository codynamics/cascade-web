// CAS-1093: account-integrity suite — the one part of CI that exercises a REAL Supabase (locally, via
// Supabase CLI + Docker; see scripts/test-integrity.mjs and supabase/config.toml). Every other job in
// qa.yml runs the app with no Supabase at all, which is how a sync pass that deleted every agent on
// sign-in (CAS-1090, 2026-09-30) reached production undetected. Each scenario here asserts on database
// rows, not only the screen — a regression that only breaks the screen while quietly leaving the account
// intact is not the class of bug this suite exists to catch.
//
// What must pass now (decision, 2026-10-01 build chat, scoping CAS-1093 AC2): S2, S3, plus S1/S6/S10 added
// by CAS-1099, plus S4/S5 un-fixme'd by CAS-1109 below (agents now move onto the account store). Every
// other scenario stayed `test.fixme()`. CAS-2319: S4's conflict half, S5, S7, S8 and S9 are now all on — the
// features they waited on (CAS-1094/1095/1096/1109) are Done — so no fixme is left in this file.
// S13 (CAS-1102, migration 0003_delete_guard.sql) asserts on that migration's own trigger directly via a
// signed-in supabase-js client, not the browser — see its own comment below.
// CAS-1099: S1 and S6 are un-fixme'd below — onboarding now commits through complete_membership(), the
// migration 0002 RPC. S10 (abandon before membership) is new. AC6's own scenario number (originally "S14")
// is stale — CAS-1137 claimed S14 for an unrelated usage_events fix in the meantime — S6 below proves the
// same email_has_account gate AC6 describes as part of its own "agents intact" story, so no separate
// scenario was added only to claim a fresh number.
// CAS-1100: S11 (a real sign-out leaves no account-data key in localStorage) and S12 (sign out of A, sign in
// as B on the same context — nothing of A visible, A's server rows unchanged) are new, and must pass.
import { test, expect } from "@playwright/test";
import {
  admin, createTestUser, seedCascades, liveCascades, liveCascadeCriteria, liveNotifyPrefs, liveUserPrefs, testEmail,
  gotoIntegrityFresh, giveAccountAnOwnListWithEveryGenre, signInFromSplash, signOutFromAccount, signInDirect, fetchOtp, emailHasAccount,
} from "./helpers.mjs";
import { settleListing, finishFlow, walkToServices, openAgentsScreenFromNav, answerWho } from "../e2e/helpers.mjs";

function idsOf(rows){ return rows.map(r => r.id).slice().sort(); }

test("S2: sign in on a clean browser context shows the account's agents, deletes none", async ({ page }) => {
  const email = testEmail("s2");
  const user = await createTestUser(email);
  const seeded = await seedCascades(user.id, [
    { name: "Loved & Acclaimed" },
    { name: "Date Night" },
  ]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  const onScreen = await page.evaluate(() => cascades.map(c => ({ id: c.id, name: c.name })));
  expect(idsOf(onScreen)).toEqual(idsOf(seeded));

  const live = await liveCascades(user.id);
  expect(idsOf(live), "sign-in on a clean context must delete nothing").toEqual(idsOf(seeded));
});

test("S3: sign out then sign back in on the same context deletes none (the 2026-09-30 incident)", async ({ page }) => {
  const email = testEmail("s3");
  const user = await createTestUser(email);
  const seeded = await seedCascades(user.id, [
    { name: "Everyday Favourites" },
    { name: "Nominees & Awards" },
  ]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  await signOutFromAccount(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  const onScreen = await page.evaluate(() => cascades.map(c => ({ id: c.id, name: c.name })));
  expect(idsOf(onScreen)).toEqual(idsOf(seeded));

  const live = await liveCascades(user.id);
  expect(idsOf(live), "the exact 2026-09-30 incident shape: a sign-out/sign-in cycle must delete nothing")
    .toEqual(idsOf(seeded));
});

// CAS-1100: a real sign-out wipes every key that mirrors account content or account sync state outright
// (wipeAccountLocalState, via the cascade-auth-change listener's signOutReset) — no leftover cache for a
// future sign-in, this device's own or anyone else's, to find or inherit.
const ACCOUNT_DATA_KEY_NAMES = ["cascade_cascades", "cascade_watched", "cascade_disliked", "cascade_blocked",
  "cascade_indifferent", "cascade_wow", "cascade_enjoyed", "cascade_notify", "cascade_watch_known",
  "cascade_notifyprefs", "cascade_prefs", "cascade_ux", "cascade_taste_base", "cascade_watch_prefs",
  "cascade_moving_seen", "cascade_" + "occ" + "asions", "cascade_onb_answers", "cascade_tutorial_seen",
  "cascade_review_sessions", "cascade_review_asked_ver"];

test("S11: sign out leaves no account-data key in localStorage", async ({ page }) => {
  const email = testEmail("s11");
  const user = await createTestUser(email);
  await seedCascades(user.id, [{ name: "S11 agent" }]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  await signOutFromAccount(page);

  const keys = await page.evaluate(() => Object.keys(localStorage));
  const accountDataKeys = keys.filter(k => k.indexOf("cascade_ops@")===0 || ACCOUNT_DATA_KEY_NAMES.includes(k));
  expect(accountDataKeys, `no account-data key may survive a sign-out; localStorage held: ${JSON.stringify(keys)}`)
    .toEqual([]);
});

test("S12: sign out of A and sign in as B on the same context shows nothing of A, and A's server rows are unchanged", async ({ page }) => {
  const emailA = testEmail("s12a");
  const userA = await createTestUser(emailA);
  const seededA = await seedCascades(userA.id, [{ name: "A agent" }]);

  const emailB = testEmail("s12b");
  const userB = await createTestUser(emailB);
  const seededB = await seedCascades(userB.id, [{ name: "B agent" }]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, emailA);
  await settleListing(page);

  await signOutFromAccount(page);
  await signInFromSplash(page, emailB);
  await settleListing(page);

  const onScreen = await page.evaluate(() => cascades.map(c => ({ id: c.id, name: c.name })));
  expect(idsOf(onScreen)).toEqual(idsOf(seededB));
  expect(onScreen.some(c => c.name === "A agent"), "nothing of A may be visible after signing in as B").toBe(false);

  const liveA = await liveCascades(userA.id);
  expect(idsOf(liveA), "A's server rows must be unchanged by B signing in on the same device")
    .toEqual(idsOf(seededA));
});

test("S4 (first half): an edit on context A reaches context B on reload", async ({ browser }) => {
  const email = testEmail("s4");
  const user = await createTestUser(email);
  const [seededAgent] = await seedCascades(user.id, [{ name: "Blockbusters" }]);

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try{
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    // CAS-1132: this job has never captured browser console/page errors — the only evidence of this
    // test's 15s timeout CI has ever produced is the bare "expected X, received Y" line. Forwarded here so
    // a run that still fails after this ticket at least prints whatever syncToAccount's own
    // console.warn("Cascade upsert", error) (or any uncaught exception) actually says, instead of nothing.
    pageA.on("console", msg => console.log(`[S4 pageA console.${msg.type()}] ${msg.text()}`));
    pageA.on("pageerror", err => console.log(`[S4 pageA pageerror] ${err}`));

    await gotoIntegrityFresh(pageA);
    await signInFromSplash(pageA, email);
    await settleListing(pageA);

    await gotoIntegrityFresh(pageB);
    await signInFromSplash(pageB, email);
    await settleListing(pageB);

    // CAS-1425: the CAS-1344 one-agent cutover removed the rename flow (Agents-screen Edit -> hub pencil). The
    // edit is now made on the Taste screen. CAS-1594: Taste no longer has a row tick, so the edit is Drama's
    // Cinema alert chip (oaToggleAlert -> saveCascades()), which must reach the server and then context B.
    // CAS-2136: CAS-2104 lists a genre row only when it is on in one of the member's own lists (onboarding leaves
    // it on Action alone), and freezes that listing (oaScreenOrder, oaScreenUnused) the moment Taste opens, so open
    // every own list to every genre BEFORE opening Taste or Drama sits in 'Genres in none of your lists'.
    await giveAccountAnOwnListWithEveryGenre(pageA);
    await openAgentsScreenFromNav(pageA);
    await expect(pageA.locator("#agentsScreen")).toHaveClass(/open/);
    const readCinema = (pg, id) => pg.evaluate((agentId) => { const c = cascades.find(x => x.id === agentId); return !!(c && c.styles && c.styles.Drama && c.styles.Drama.al && c.styles.Drama.al.cinema); }, id);
    const before = await readCinema(pageA, seededAgent.id);
    const want = !before;
    await pageA.locator('.oarow[data-style="Drama"] .oarowleft').click();
    await pageA.locator('.oarow[data-style="Drama"] .oachip', { hasText: "Cinema" }).click();

    // CAS-1132: bisect "the UI never committed the edit locally" from "the commit landed but the push to
    // the server failed/never fired" before ever asking the (real) network.
    await expect.poll(() => readCinema(pageA, seededAgent.id), { timeout: 5_000 }).toBe(want);

    // CAS-1109: saveCascades() pushes through acctOp immediately now, no debounce to wait out — this just
    // makes sure the queue is drained rather than racing the network.
    await pageA.evaluate(() => window.CascadePersistence.syncNow());

    await expect.poll(async () => {
      const criteria = await liveCascadeCriteria(seededAgent.id);
      return !!(criteria && criteria.styles && criteria.styles.Drama && criteria.styles.Drama.al && criteria.styles.Drama.al.cinema);
    }, { timeout: 15_000 }).toBe(want);

    await pageB.reload();
    await pageB.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
    await settleListing(pageB);
    // CAS-1132: expect.poll's callback is re-invoked with no arguments — the earlier `(id) => ...` here
    // always ran with id===undefined, so this always read cascades.find(x => x.id === undefined) (undefined),
    // never seededAgent.id, however long it polled. Captured via closure instead, like every other poll in
    // this file (see S7's identical fix, 25503c7).
    await expect.poll(() => readCinema(pageB, seededAgent.id), { timeout: 15_000 }).toBe(want);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("S1: a new member's onboarded roster exists on the server", async ({ page }) => {
  // Walk real onboarding (splash → flow → membScreen → sign-up) to a brand-new account and assert its
  // roster exists in `cascades` server-side, through the real complete_membership() RPC — not a direct
  // insert this suite would otherwise be blind to.
  // CAS-1099 (requeue): this is the first scenario in this suite to drive a browser-side client.rpc() call
  // against the local stack — forwarded the same way CAS-1132's S4 fix (25503c7) did, since a prior run of
  // this exact test failed on a bare `locator.click` timeout with no other evidence in the CI log.
  page.on("console", msg => console.log(`[S1 console.${msg.type()}] ${msg.text()}`));
  page.on("pageerror", err => console.log(`[S1 pageerror] ${err}`));
  const email = testEmail("s1");

  await gotoIntegrityFresh(page);
  await page.locator("#splashCta").click();
  await walkToServices(page, "cinema");
  await finishFlow(page);

  await page.locator("#membEmail").fill(email);
  // CAS-1568: the web has no approved list since CAS-1565; a brand-new account gets in with the CASCADEFRIENDS
  // promo code, checked here and redeemed against the real local stack at sign-in.
  await page.locator("#membPromoLink").click();
  await page.locator("#membPromoCode").fill("CASCADEFRIENDS");
  await page.locator("#membPromoApply").click();
  await expect(page.locator("#membPromo .membpromook")).toBeVisible({ timeout: 30_000 });
  await page.locator(".membcta").click();
  // CAS-1169: the code is confirmed on #membScreen itself (State B), never on #authModal.
  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  const code = await fetchOtp(email);
  await page.locator("#membCode").fill(code);
  await page.locator(".membcta").click();
  await expect(page.locator("#membScreen.open")).toBeHidden({ timeout: 30_000 });
  await settleListing(page);

  const userId = await page.evaluate(() => window.CascadeAuth.user.id);
  const onScreenIds = await page.evaluate(() => cascades.map(c => c.id).sort());
  expect(onScreenIds.length, "onboarding must have committed at least one agent").toBeGreaterThan(0);

  const live = await liveCascades(userId);
  expect(idsOf(live)).toEqual(onScreenIds);

  // CAS-1578: the agent ids alone passed while the onboarding answers were lost (a view-only user_prefs stub
  // written before complete_membership() made it answer 'account_exists'). The real user_prefs row must carry
  // every onboarding answer, and be the row complete_membership() stamped.
  const local = await page.evaluate(() => {
    const r = window.CascadePersistence.userPrefsRow();
    return { sub_services:r.sub_services, store_services:r.store_services, taste:r.taste, watch_windows:r.watch_windows };
  });
  expect(Object.keys(local.watch_windows || {}).length, "onboarding chose cinema + rent, so windows exist on screen").toBeGreaterThan(0);
  const prefsRow = await liveUserPrefs(userId);
  expect(prefsRow, "a user_prefs row exists").not.toBeNull();
  expect(prefsRow.membership_completed_at, "complete_membership stamped the row").not.toBeNull();
  expect([...(prefsRow.sub_services||[])].sort()).toEqual([...(local.sub_services||[])].sort());
  expect([...(prefsRow.store_services||[])].sort()).toEqual([...(local.store_services||[])].sort());
  expect(prefsRow.watch_windows).toEqual(local.watch_windows);
  expect(prefsRow.taste).toEqual(local.taste);

  // And it survives a reload — the account, not the device, holds the roster.
  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await settleListing(page);
  expect(await page.evaluate(() => cascades.map(c => c.id).sort())).toEqual(onScreenIds);
});

test("S4 (second half): editing the same agent on both contexts gets a conflict toast, no data lost", async ({ browser }) => {
  // CAS-2319: both contexts load the same agent (same updated_at), A renames it and the server confirms, then B
  // renames the SAME agent while still holding the pre-A updated_at. acctOp's update sends expectUpdatedAt, the
  // server touches 0 rows, and B must toast "Updated on another device", adopt A's row, and push nothing more.
  // Nothing is lost: both agents still exist server-side, A's name is the one that stands, B's screen shows it.
  const email = testEmail("s4b");
  const user = await createTestUser(email);
  const [agent, other] = await seedCascades(user.id, [{ name: "S4b contested" }, { name: "S4b bystander" }]);

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try{
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    for(const pg of [pageA, pageB]){
      await gotoIntegrityFresh(pg);
      await signInFromSplash(pg, email);
      await settleListing(pg);
    }
    // toast() text is shown for ~3 s and overwritten by the next toast, so record every one B shows.
    await pageB.evaluate(() => {
      window.__toasts = [];
      new MutationObserver(() => { const t = document.getElementById("toast"); if(t && t.textContent) window.__toasts.push(t.textContent); })
        .observe(document.getElementById("toast"), { childList: true, characterData: true, subtree: true });
    });
    const rename = (pg, name) => pg.evaluate(([id, n]) => { cascades.find(c => c.id === id).name = n; saveCascades(); }, [agent.id, name]);
    const liveName = async () => {
      const { data } = await admin.from("cascades").select("name").eq("id", agent.id).single();
      return data && data.name;
    };

    await rename(pageA, "S4b renamed on A");
    await pageA.evaluate(() => window.CascadePersistence.syncNow());
    await expect.poll(liveName, { timeout: 15_000 }).toBe("S4b renamed on A");

    await rename(pageB, "S4b renamed on B");
    await pageB.evaluate(() => window.CascadePersistence.syncNow());
    await expect.poll(() => pageB.evaluate(() => window.__toasts.includes("Updated on another device")), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => pageB.evaluate(id => (cascades.find(c => c.id === id) || {}).name, agent.id), { timeout: 15_000 })
      .toBe("S4b renamed on A");

    expect(await liveName(), "the loser's rename must not overwrite the winner's").toBe("S4b renamed on A");
    const live = await liveCascades(user.id);
    expect(idsOf(live), "a conflict must lose no agent").toEqual(idsOf([agent, other]));
    expect(live.find(r => r.id === other.id).name, "the other agent is untouched").toBe("S4b bystander");
    expect(await pageB.evaluate(() => cascades.length), "B's screen still shows both agents").toBe(2);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("S5: deleting one agent on A leaves the others intact on B", async ({ browser }) => {
  // CAS-2319: the one-agent app (CAS-1344) has no Agents-screen delete button any more, but deleteAgentAsk (the
  // confirm() + deleteCascadeFromAccount -> rpc delete_agent path, the only thing that ever removes an agent from
  // the account) is still the single delete code path, so it is driven directly. Three agents are seeded; A
  // deletes one; the server row is soft-deleted and the other two are untouched, on the server and on B.
  const email = testEmail("s5");
  const user = await createTestUser(email);
  const seeded = await seedCascades(user.id, [{ name: "S5 keep one" }, { name: "S5 delete me" }, { name: "S5 keep two" }]);
  const doomed = seeded.find(r => r.name === "S5 delete me");
  const kept = seeded.filter(r => r.id !== doomed.id);

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try{
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    pageA.on("dialog", d => d.accept());
    for(const pg of [pageA, pageB]){
      await gotoIntegrityFresh(pg);
      await signInFromSplash(pg, email);
      await settleListing(pg);
    }
    const deleted = await pageA.evaluate(id => deleteAgentAsk(cascades.find(c => c.id === id)), doomed.id);
    expect(deleted, "deleteAgentAsk reports the agent was deleted").toBe(true);

    await expect.poll(async () => idsOf(await liveCascades(user.id)), { timeout: 15_000 }).toEqual(idsOf(kept));
    const { data: row } = await admin.from("cascades").select("deleted_at").eq("id", doomed.id).single();
    expect(row.deleted_at, "delete_agent soft-deletes the one row").not.toBeNull();

    await pageB.reload();
    await pageB.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
    await settleListing(pageB);
    await expect.poll(() => pageB.evaluate(() => cascades.map(c => c.id).sort()), { timeout: 15_000 }).toEqual(idsOf(kept));
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("S6: onboarding into a previously-held account by email keeps that account's agents intact", async ({ page }) => {
  // A fresh context walks onboarding, building its own draft roster, then types an email that already has
  // an account — X's existing server-side agents must survive un-touched, not be overwritten by the fresh
  // onboarding roster. AC6's own gate (email_has_account, no code sent) is what actually prevents the
  // overwrite here — this is also the scenario that proves AC6 (see the header comment on S14's stale number).
  // CAS-1099 (requeue): forwarded for the same reason as S1 above — a prior run failed with no browser-side
  // evidence in the CI log.
  page.on("console", msg => console.log(`[S6 console.${msg.type()}] ${msg.text()}`));
  page.on("pageerror", err => console.log(`[S6 pageerror] ${err}`));
  const email = testEmail("s6");
  const user = await createTestUser(email);
  const seeded = await seedCascades(user.id, [{ name: "Existing Agent" }]);

  await gotoIntegrityFresh(page);
  await page.locator("#splashCta").click();
  await walkToServices(page, "cinema");
  await finishFlow(page);   // builds a fresh draft roster in memory, never reaching the server

  await page.locator("#membEmail").fill(email);
  await page.locator(".membcta").click();
  // AC6: no code is requested — the message and Sign in button show instead.
  await expect(page.locator("#membAcctExists")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#authVerify")).toBeHidden();
  await page.locator("#membSigninBtn").click();
  await expect(page.locator("#authSignedOut")).toBeVisible();
  expect(await page.locator("#authEmail").inputValue()).toBe(email);
  await page.locator("#authContinue").click();
  await expect(page.locator("#authVerify")).toBeVisible({ timeout: 30_000 });
  const code = await fetchOtp(email);
  await page.locator("#authCode").fill(code);
  await page.locator("#authVerifyBtn").click();
  await expect(page.locator("#authModal.open")).toBeHidden({ timeout: 30_000 });
  await settleListing(page);

  const onScreenIds = await page.evaluate(() => cascades.map(c => c.id).sort());
  expect(onScreenIds).toEqual(idsOf(seeded));
  const live = await liveCascades(user.id);
  expect(idsOf(live)).toEqual(idsOf(seeded));
});

test("S10: abandoning onboarding before membership completes leaves no server-side rows for that email", async ({ page }) => {
  // Change 4's exact shape: a reload abandons the draft (never written anywhere) rather than completing
  // membership. email_has_account — the real server-side check this ticket's own email gate uses — must
  // say false, proving no row for this email exists at all, not merely that `cascades` is empty for it.
  // CAS-1099 (requeue): forwarded for the same reason as S1 above — a prior run failed with no browser-side
  // evidence in the CI log.
  page.on("console", msg => console.log(`[S10 console.${msg.type()}] ${msg.text()}`));
  page.on("pageerror", err => console.log(`[S10 pageerror] ${err}`));
  const email = testEmail("s10");

  await gotoIntegrityFresh(page);
  await page.locator("#splashCta").click();
  await walkToServices(page, "cinema");
  await finishFlow(page);
  await page.locator("#membEmail").fill(email);

  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));

  const hasAccount = await emailHasAccount(email);
  expect(hasAccount, "abandoning before membership must leave no server-side account for this email").toBe(false);
});

// CAS-1096: verdicts (user_films) moved onto acctOp — S7 proves a verdict set by hand on one device reaches
// another on reload, and clearing it back out is a delete of exactly that one row, every other row untouched.
test("S7: mark a film watched on A -> B shows it after reload; clear it on A leaves every other user_films row intact", async ({ browser }) => {
  // CAS-2319: no longer fixme'd — the features it waited on (CAS-1095/CAS-1096) are Done.
  const email = testEmail("s7");
  const user = await createTestUser(email);
  // CAS-1132: a signed-in account with zero agents routes straight into onboarding (afterSignIn's
  // "signin_empty_account" branch, CAS-1082) instead of the listing settleListing() waits on — this suite's
  // own S2/S3/S4 already seed an agent before signing in for exactly this reason; S7 only forgot to.
  await seedCascades(user.id, [{ name: "S7 agent" }]);
  const otherRows = [
    { user_id: user.id, movie_id: "9700001", status: "liked" },
    { user_id: user.id, movie_id: "9700002", status: "disliked" },
  ];
  const { error: seedErr } = await admin.from("user_films").insert(otherRows);
  if(seedErr) throw new Error(`seeding user_films failed: ${seedErr.message}`);

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try{
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await gotoIntegrityFresh(pageA);
    await signInFromSplash(pageA, email);
    await settleListing(pageA);

    await gotoIntegrityFresh(pageB);
    await signInFromSplash(pageB, email);
    await settleListing(pageB);

    const filmId = await pageA.evaluate(() => MOVIES[0].tmdb_id);

    await pageA.evaluate((id) => window.setOpinion(id, "liked"), filmId);

    await expect.poll(async () => {
      const { data } = await admin.from("user_films").select("status")
        .eq("user_id", user.id).eq("movie_id", String(filmId)).maybeSingle();
      return data && data.status;
    }, { timeout: 15_000 }).toBe("liked");

    await pageB.reload();
    await pageB.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
    await settleListing(pageB);
    // CAS-1132: expect.poll's callback is re-invoked with no arguments — a callback declared to take one
    // (the earlier `(id) => ...` here) always ran with id===undefined, so this always read opinionOf(undefined)
    // (""), never the real filmId, however long it polled. Captured via closure instead, like every other
    // poll in this file already does.
    await expect.poll(
      () => pageB.evaluate((mid) => opinionOf(mid), filmId),
      { timeout: 15_000 },
    ).toBe("liked");

    // Tapping the same lit answer again clears it (CAS-100) — an explicit delete of that one row.
    await pageA.evaluate((id) => window.setOpinion(id, "liked"), filmId);

    await expect.poll(async () => {
      const { data } = await admin.from("user_films").select("movie_id,status").eq("user_id", user.id);
      return (data || []).map(r => `${r.movie_id}:${r.status}`).sort();
    }, { timeout: 15_000 }).toEqual(["9700001:liked", "9700002:disliked"]);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

// CAS-1096: Watch On (film_watch) and picks/pins (film_picks) also moved onto acctOp — S8 proves every one
// of them (plus a verdict, user_films) survives the exact 2026-09-30-incident shape (a sign-out/sign-in
// cycle on the same context), on screen and server-side, unlike anything that would come back from a whole-
// table diff resync.
test("S8: sign out then sign back in leaves every verdict, Watch On and pin intact", async ({ page }) => {
  // CAS-2319: no longer fixme'd (see S7).
  const email = testEmail("s8");
  const user = await createTestUser(email);
  // CAS-1132: same zero-agent-routes-to-onboarding gap as S7 — see its comment above.
  await seedCascades(user.id, [{ name: "S8 agent" }]);
  const verdictId = "9800001", watchId = "9800002", pickId = "9800003", pinId = "9800004";
  const seeds = [
    admin.from("user_films").insert({ user_id: user.id, movie_id: verdictId, status: "wow" }),
    admin.from("film_watch").insert({ user_id: user.id, movie_id: watchId,
      windows: ["stream", "rent"], sources: { stream: "manual", rent: "manual" } }),
    admin.from("film_picks").insert({ user_id: user.id, movie_id: pickId, state: "mine", pinned_to: [], not_in: [] }),
    admin.from("film_picks").insert({ user_id: user.id, movie_id: pinId, state: null, pinned_to: ["s8-fake-agent"], not_in: [] }),
  ];
  for(const seed of await Promise.all(seeds)){
    if(seed.error) throw new Error(`S8 seeding failed: ${seed.error.message}`);
  }

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  const readState = ([a, b, c, d]) => ({
    verdict: opinionOf(Number(a)),
    watch: (notify[b] && notify[b].wins) ? Object.keys(notify[b].wins).filter(k => notify[b].wins[k]).sort() : [],
    pick: notify[c] && notify[c].source,
    pin: (notify[d] && notify[d].pinnedTo) || [],
  });
  // CAS-1132: settleListing() only waits on the cascades listing (#groups .group) — it says nothing about
  // user_films/film_picks, which load in the same fireAccountFanout() Promise.allSettled but (unlike
  // film_watch/user_prefs/notify_prefs's filmWatchReady/userPrefsReady/notifyPrefsReady — see app_template.html)
  // have no readiness flag of their own for a test to wait on instead. A one-shot read right after
  // settleListing() can win that race and read empty state despite the data already being seeded; poll
  // instead, the same way every other post-sign-in/post-reload read of this suite already does (S4, S7, S9).
  const before = { verdict: "wow", watch: ["rent", "stream"], pick: "manual", pin: ["s8-fake-agent"] };
  await expect.poll(
    () => page.evaluate(readState, [verdictId, watchId, pickId, pinId]),
    { timeout: 15_000 },
  ).toEqual(before);

  await signOutFromAccount(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  await expect.poll(
    () => page.evaluate(readState, [verdictId, watchId, pickId, pinId]),
    { timeout: 15_000 },
  ).toEqual(before);

  const liveFilms = await admin.from("user_films").select("movie_id,status").eq("user_id", user.id);
  expect(liveFilms.data).toEqual([{ movie_id: verdictId, status: "wow" }]);
  const liveWatch = await admin.from("film_watch").select("movie_id,windows").eq("user_id", user.id);
  expect(liveWatch.data.map(r => r.movie_id)).toEqual([watchId]);
  expect([...liveWatch.data[0].windows].sort()).toEqual(["rent", "stream"]);
});

// CAS-1095: user_prefs moved onto per-column acctOp updates — S9 proves two devices can each change a
// different column of the SAME row concurrently (one a user_prefs column, the other a different user_prefs
// column plus a notify_prefs column) with no updated_at conflict check, and both changes still survive on
// both devices after a reload — the "last write of EACH column wins independently" rule this ticket adds.
test("S9: a service change on A, a language change on B, and a notify switch on B all land on both after reload", async ({ browser }) => {
  // CAS-2319: no longer fixme'd (see S7).
  const email = testEmail("s9");
  const user = await createTestUser(email);
  // CAS-1132: same zero-agent-routes-to-onboarding gap as S7/S8 — see S7's comment above.
  await seedCascades(user.id, [{ name: "S9 agent" }]);
  await admin.from("user_prefs").insert({ user_id: user.id });
  await admin.from("notify_prefs").insert({ user_id: user.id });

  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  try{
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await gotoIntegrityFresh(pageA);
    await signInFromSplash(pageA, email);
    await settleListing(pageA);

    await gotoIntegrityFresh(pageB);
    await signInFromSplash(pageB, email);
    await settleListing(pageB);

    // A changes a service (user_prefs.sub_services).
    await pageA.evaluate(() => { prefs.sub.add("Stan"); savePrefs(); pushPrefsCols(["sub_services", "store_services"]); });

    // B changes a language (user_prefs.taste.langs) and a notification switch (notify_prefs.in_app) —
    // two different settings, two different acctOp updates, from the same device.
    await pageB.evaluate(() => { tasteBase.langs = ["en", "fr"]; saveTasteBase(); });
    await pageB.evaluate(() => { notifyPrefs.inApp = false; saveNotifyPrefs(); });

    await expect.poll(async () => {
      const { data } = await admin.from("user_prefs").select("sub_services,taste").eq("user_id", user.id).single();
      return data && data.sub_services && data.sub_services.includes("Stan") && data.taste && JSON.stringify(data.taste.langs);
    }, { timeout: 15_000 }).toBe(JSON.stringify(["en", "fr"]));

    await expect.poll(async () => {
      const { data } = await admin.from("notify_prefs").select("in_app").eq("user_id", user.id).single();
      return data && data.in_app;
    }, { timeout: 15_000 }).toBe(false);

    await pageA.reload();
    await pageA.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
    await settleListing(pageA);
    await pageB.reload();
    await pageB.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
    await settleListing(pageB);

    for(const page of [pageA, pageB]){
      const state = await page.evaluate(() => ({ sub: [...prefs.sub], langs: tasteBase.langs, inApp: notifyPrefs.inApp }));
      expect(state.sub).toContain("Stan");
      expect(state.langs).toEqual(["en", "fr"]);
      expect(state.inApp).toBe(false);
    }
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

// CAS-1102: migration 0003 enforces at the DATABASE level that a client deletes at most one account row
// per statement, and that cascades can never be client-hard-deleted at all. This asserts on the trigger
// itself, not app behaviour, so it drives a real signed-in supabase-js client directly (signInDirect) —
// no browser, no page — the same way tests/rls/matrix.mjs probes RLS from the anon side.
test("S13: a client may delete at most one account row per statement; cascades cannot be hard-deleted; delete_my_account still removes everything", async () => {
  const email = testEmail("s13");
  const user = await createTestUser(email);
  const userClient = await signInDirect(email);

  const seedRows = [
    { user_id: user.id, movie_id: "9900001", status: "liked" },
    { user_id: user.id, movie_id: "9900002", status: "disliked" },
  ];
  const { error: seedErr } = await admin.from("user_films").insert(seedRows);
  if(seedErr) throw new Error(`S13 seeding failed: ${seedErr.message}`);

  // Deleting both of the caller's own user_films rows in one statement is refused; both remain.
  const bulkDelete = await userClient.from("user_films").delete().eq("user_id", user.id);
  expect(bulkDelete.error, "a two-row delete in one statement must be refused").toBeTruthy();
  const afterBulk = await admin.from("user_films").select("movie_id").eq("user_id", user.id);
  expect(afterBulk.data.map(r => r.movie_id).sort()).toEqual(["9900001", "9900002"]);

  // Deleting exactly one succeeds.
  const oneDelete = await userClient.from("user_films").delete()
    .eq("user_id", user.id).eq("movie_id", "9900001");
  expect(oneDelete.error, "a single-row delete must succeed").toBeFalsy();
  const afterOne = await admin.from("user_films").select("movie_id").eq("user_id", user.id);
  expect(afterOne.data.map(r => r.movie_id)).toEqual(["9900002"]);

  // A client delete on cascades is refused outright, even for exactly one row.
  const [agent] = await seedCascades(user.id, [{ name: "S13 agent" }]);
  const cascadeDelete = await userClient.from("cascades").delete().eq("id", agent.id);
  expect(cascadeDelete.error, "a client cascades delete must be refused").toBeTruthy();
  const liveAgent = await admin.from("cascades").select("id").eq("id", agent.id);
  expect(liveAgent.data.length).toBe(1);

  // delete_my_account (security definer) still removes everything, unaffected by the guard above.
  const rpcResult = await userClient.rpc("delete_my_account");
  expect(rpcResult.error, "delete_my_account must still succeed").toBeFalsy();
  const afterAccountCascades = await admin.from("cascades").select("id").eq("user_id", user.id);
  expect(afterAccountCascades.data.length).toBe(0);
  const afterAccountFilms = await admin.from("user_films").select("movie_id").eq("user_id", user.id);
  expect(afterAccountFilms.data.length).toBe(0);
});

// CAS-1137: usage_events_insert's with check rejected every row where data is null (pg_column_size(null)
// is null, and a with check that evaluates to null — not true — fails the row), which is how a signed-in
// user's whole usage_events flush came back 42501 (queueUsageEvent's many call sites with no data argument
// — splash_shown, flow_start, etc. — always send data: null). Drives a real signed-in supabase-js client
// directly, the same way S13 asserts on a policy/trigger rather than app behaviour.
// CAS-1155: a new account starts with email alerts ON, addressed to whatever email it signed up (or first
// signed in) with — not notifyPrefsDefault()'s signed-out device default (emailOn:false), which is what every
// account got before this ticket (membCompleteNewMembership() and loadNotifyPrefs()'s bootstrap insert both
// used to carry that default straight to the server). A row that already exists is never touched either way.
test("CAS-1155 S1: a new sign-up's notify_prefs row has email alerts on, addressed to the sign-up email", async ({ page }) => {
  page.on("console", msg => console.log(`[CAS-1155 S1 console.${msg.type()}] ${msg.text()}`));
  page.on("pageerror", err => console.log(`[CAS-1155 S1 pageerror] ${err}`));
  const email = testEmail("cas1155-s1");

  await gotoIntegrityFresh(page);
  await page.locator("#splashCta").click();
  await walkToServices(page, "cinema");
  await finishFlow(page);

  await page.locator("#membEmail").fill(email);
  await page.locator(".membcta").click();
  // CAS-1169: the code is confirmed on #membScreen itself (State B), never on #authModal.
  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  const code = await fetchOtp(email);
  await page.locator("#membCode").fill(code);
  await page.locator(".membcta").click();
  await expect(page.locator("#membScreen.open")).toBeHidden({ timeout: 30_000 });
  await settleListing(page);

  const userId = await page.evaluate(() => window.CascadeAuth.user.id);
  await expect.poll(async () => {
    const row = await liveNotifyPrefs(userId);
    return row && { email_on: row.email_on, email_address: row.email_address };
  }, { timeout: 15_000 }).toEqual({ email_on: true, email_address: email });

  // AC: Settings' "How you're told" row shows Email and the sign-up address — read from the rendered DOM,
  // not notifyPrefs, so a load that wrote the server row but never updated the in-memory copy would be caught.
  await page.evaluate(() => window.openSettings());
  const row = page.locator("#settingsBody .urow", { hasText: "Notification Settings" });
  await expect(row).toContainText("Email");
  await expect(row).toContainText(email);
});

test("CAS-1155 S2: a missing notify_prefs row turns email alerts on at sign-in; an existing off row stays off", async ({ page }) => {
  const email = testEmail("cas1155-s2");
  const user = await createTestUser(email);
  // CAS-1132: a signed-in account with zero agents routes straight into onboarding instead of the listing
  // settleListing() waits on — seed one agent for exactly the reason S2/S3/S7 above already do.
  await seedCascades(user.id, [{ name: "CAS-1155 agent" }]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  await expect.poll(async () => {
    const row = await liveNotifyPrefs(user.id);
    return row && { email_on: row.email_on, email_address: row.email_address };
  }, { timeout: 15_000 }).toEqual({ email_on: true, email_address: email });

  // An account whose existing row is already off must stay off — the bootstrap-only default above must
  // never touch a row that already exists.
  const emailOff = testEmail("cas1155-s2-off");
  const userOff = await createTestUser(emailOff);
  await seedCascades(userOff.id, [{ name: "CAS-1155 off agent" }]);
  const { error: seedErr } = await admin.from("notify_prefs")
    .insert({ user_id: userOff.id, email_on: false, email_address: null });
  if(seedErr) throw new Error(`CAS-1155 S2 seeding failed: ${seedErr.message}`);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, emailOff);
  await settleListing(page);

  const rowOff = await liveNotifyPrefs(userOff.id);
  expect(rowOff.email_on, "a row that already exists off must never be flipped on at sign-in").toBe(false);
});

test("S14: a signed-in client's usage_events insert succeeds with queueUsageEvent's exact row shape (data: null included); the same client cannot attribute a row to another user", async () => {
  const email = testEmail("s14");
  const user = await createTestUser(email);
  const userClient = await signInDirect(email);

  // AC1: the exact row shape queueUsageEvent sends, including the common data: null case.
  const ownRow = { user_id: user.id, client_key: "s14-client", session: "s14-session", type: "splash_shown", data: null };
  const ownInsert = await userClient.from("usage_events").insert(ownRow);
  expect(ownInsert.error, "a signed-in user's own usage_events insert must succeed").toBeFalsy();

  // AC2: the same client may not attribute a row to someone else's user id.
  const otherUser = await createTestUser(testEmail("s14-other"));
  const otherRow = { user_id: otherUser.id, client_key: "s14-client", session: "s14-session", type: "splash_shown", data: null };
  const otherInsert = await userClient.from("usage_events").insert(otherRow);
  expect(otherInsert.error, "a signed-in user must not be able to attribute a usage_events row to another user")
    .toBeTruthy();
});

// CAS-1679: the signed-in reload-persistence half of tests/e2e/taste.spec.mjs's CAS-1594 case. A guest device keeps
// no agent of its own, so that e2e test can no longer reload; here the account holds the agent, so a score-adjustment
// step must reach the server and survive a real reload.
test("S15: a Taste score-adjustment step saves to the server and survives a reload", async ({ page }) => {
  const email = testEmail("s15");
  const user = await createTestUser(email);
  const [seededAgent] = await seedCascades(user.id, [{ name: "Blockbusters" }]);

  await gotoIntegrityFresh(page);
  await signInFromSplash(page, email);
  await settleListing(page);

  // CAS-2136: Taste freezes its listing when it opens, so open every own list to every genre BEFORE opening it.
  await giveAccountAnOwnListWithEveryGenre(page);
  await openAgentsScreenFromNav(page);
  await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
  const row = page.locator('.oarow[data-style="Drama"]');
  await row.locator(".oarowleft").click();
  // CAS-2125: only rated or hand-set sub-genre rows are listed; a fresh account's steps sit behind "Show the others".
  const showAll = row.locator(".oacshowall");
  if(await showAll.count()) await showAll.click();
  const step = row.locator('.oacstep[data-step="-10"]').first();
  await expect(step).toBeVisible();
  const key = await step.getAttribute("data-key");
  await step.click();
  const readLocal = () => page.evaluate(k => oneAgentCriteria().combo[k], key);
  await expect.poll(readLocal).toBe(-10);

  await page.evaluate(() => window.CascadePersistence.syncNow());
  await expect.poll(async () => {
    const criteria = await liveCascadeCriteria(seededAgent.id);
    return criteria && criteria.combo ? criteria.combo[key] : undefined;
  }, { timeout: 15_000 }).toBe(-10);

  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await settleListing(page);
  await expect.poll(async () => {
    try { return await readLocal(); } catch(e){ return undefined; }
  }, { timeout: 15_000 }).toBe(-10);
});

// CAS-2225 (MEMB-017, was planned under CAS-1945): every onboarding answer survives code confirmation and
// complete_membership(). One walk answers who (partner), services (two streaming + one rental), the most-used
// service, genres (one favourite, one include) and a favourite person; then the account's own user_prefs row is
// checked for each, and so is the app, before and after a reload. Each answer has its own assertion, so dropping any
// one of them fails this test.
test("S16: every onboarding answer survives code confirmation and complete_membership, before and after a reload", async ({ page }) => {
  page.on("console", msg => console.log(`[S16 console.${msg.type()}] ${msg.text()}`));
  page.on("pageerror", err => console.log(`[S16 pageerror] ${err}`));
  const email = testEmail("s16");

  await gotoIntegrityFresh(page);
  await page.locator("#splashCta").click();
  const cta = page.locator("#oafCta");
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");
  await cta.click();
  // Who: 18 or over, with a partner (so the Partner list exists).
  await answerWho(page, { age: "18plus", partner: "yes", children: "no" });
  await cta.click();
  await expect(page.locator("#oafSvcStores")).toBeVisible();

  // Services: the answers are read from the app's own lists, never hard-coded, so a catalogue change cannot break the test.
  const picked = await page.evaluate(() => ({
    subs: PRIMARY_SUB_SERVICES.filter(k => SUB_SERVICES.includes(k)).slice(0, 2),
    store: STORE_SERVICES[0],
    genreFav: ONE_AGENT_SETUP_STYLES[0],
    genreIncl: ONE_AGENT_SETUP_STYLES[1],
  }));
  expect(picked.subs.length, "two streaming services to pick").toBe(2);
  const [subA, subB] = picked.subs;
  const chipName = key => page.evaluate(k => svcName(k), key);
  await page.locator("#oafSvcSubs .chip.svc", { hasText: await chipName(subA) }).first().click();
  await page.locator("#oafSvcSubs .chip.svc", { hasText: await chipName(subB) }).first().click();
  await page.locator("#oafSvcStores .chip.svc", { hasText: await chipName(picked.store) }).first().click();
  expect(await page.evaluate(() => [[...prefs.sub].sort(), [...prefs.store].sort()]))
    .toEqual([[subA, subB].sort(), [picked.store]]);
  await cta.click();

  // Most-used service: the second one, so "first chip by default" cannot pass.
  await expect(page.locator("#oafTopSvcOpts")).toBeVisible();
  await expect(page.locator("#oafScreen:not([data-busy])")).toBeVisible();
  await page.locator(`#oafTopSvcOpts .chip[data-val="${subB}"]`).click();
  await cta.click();

  // Genres: one favourite, one include.
  await expect(page.locator("#oafFavGrid")).toBeVisible();
  await page.locator(`.favcell[data-style="${picked.genreFav}"] .favseg[data-pick="fav"]`).click();
  await page.locator(`.favcell[data-style="${picked.genreIncl}"] .favseg[data-pick="incl"]`).click();
  await cta.click();

  // Favourite person.
  await expect(page.locator("#oafP_person")).toBeVisible();
  await page.locator("#oafP_person").fill("Cate Blanchett");
  await cta.click();

  // Done -> Start watching -> membership. finishFlow() walks the rest from here (the done screen).
  await finishFlow(page);

  await page.locator("#membEmail").fill(email);
  await page.locator("#membPromoLink").click();
  await page.locator("#membPromoCode").fill("CASCADEFRIENDS");
  await page.locator("#membPromoApply").click();
  await expect(page.locator("#membPromo .membpromook")).toBeVisible({ timeout: 30_000 });
  await page.locator(".membcta").click();
  await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
  await page.locator("#membCode").fill(await fetchOtp(email));
  await page.locator(".membcta").click();
  await expect(page.locator("#membScreen.open")).toBeHidden({ timeout: 30_000 });
  await settleListing(page);

  const userId = await page.evaluate(() => window.CascadeAuth.user.id);
  await page.evaluate(() => window.CascadePersistence.syncNow());

  const readApp = () => page.evaluate(() => ({
    sub: [...prefs.sub].sort(),
    store: [...prefs.store].sort(),
    windows: JSON.parse(JSON.stringify(watchPrefs)),
    taste: JSON.parse(JSON.stringify(tasteBase)),
    moods: watchMoods.map(m => ({ id: m.id, name: m.name, svc: m.svc || null, people: m.people || null,
      styles: m.styles || [], favs: m.favs || [] })),
  }));
  // The lists are written to the server just after complete_membership() resolves, so poll for them.
  await expect.poll(async () => {
    const row = await liveUserPrefs(userId);
    return row && row.view && Array.isArray(row.view.moods) ? row.view.moods.length : 0;
  }, { timeout: 30_000, message: "onboarding's lists reach user_prefs.view.moods" }).toBeGreaterThan(0);

  const checkAll = async (when) => {
    const app = await readApp();
    const row = await liveUserPrefs(userId);
    expect(row, `${when}: a user_prefs row exists`).not.toBeNull();
    expect(row.membership_completed_at, `${when}: complete_membership stamped the row`).not.toBeNull();
    // Services: both streaming services and the rental service, on the server and in the app.
    expect([...(row.sub_services || [])].sort(), `${when}: streaming services on the server`).toEqual([subA, subB].sort());
    expect([...(row.store_services || [])].sort(), `${when}: rental service on the server`).toEqual([picked.store]);
    expect(app.sub, `${when}: streaming services in the app`).toEqual([subA, subB].sort());
    expect(app.store, `${when}: rental service in the app`).toEqual([picked.store]);
    // Windows and taste: present on the server and equal to what the app shows.
    expect(Object.keys(row.watch_windows || {}).length, `${when}: watch windows on the server`).toBeGreaterThan(0);
    expect(row.watch_windows, `${when}: watch windows match the app`).toEqual(app.windows);
    expect(row.taste, `${when}: taste on the server`).not.toBeNull();
    expect(row.taste, `${when}: taste matches the app`).toEqual(app.taste);
    // Lists: Me carries the genres, the most-used service and the favourite person each have a list, Partner exists.
    const server = (row.view && row.view.moods) || [];
    for(const [where, moods] of [["server", server], ["app", app.moods]]){
      const byId = id => moods.find(m => m.id === id);
      const me = byId("me");
      expect(me, `${when}: the Me list exists (${where})`).toBeTruthy();
      expect(me.styles, `${when}: Me holds the favourite genre (${where})`).toContain(picked.genreFav);
      expect(me.styles, `${when}: Me holds the included genre (${where})`).toContain(picked.genreIncl);
      expect(me.favs, `${when}: Me marks only the favourite genre as a favourite (${where})`).toEqual([picked.genreFav]);
      const top = byId("topsvc");
      expect(top, `${when}: a list exists for the most-used service (${where})`).toBeTruthy();
      expect(top.svc, `${when}: the most-used service is the one picked, not the first chip (${where})`).toBe(subB);
      const person = byId("fav-person");
      expect(person, `${when}: a list exists for the favourite person (${where})`).toBeTruthy();
      expect(person.people, `${when}: the favourite person (${where})`).toBe("Cate Blanchett");
      expect(byId("date"), `${when}: the Partner list exists (${where})`).toBeTruthy();
    }
    return app;
  };

  await checkAll("before reload");
  // Shown in the app: the favourite person's list is on screen on Watch.
  await expect(page.getByText("Cate Blanchett").first()).toBeAttached();

  await page.reload();
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  await expect.poll(() => page.evaluate(() => window.CascadeAuth.status), { timeout: 30_000 }).toBe("signed-in");
  await settleListing(page);
  await expect.poll(async () => (await readApp()).moods.length, { timeout: 30_000 }).toBeGreaterThan(0);
  await checkAll("after reload");
  await expect(page.getByText("Cate Blanchett").first()).toBeAttached();
});
