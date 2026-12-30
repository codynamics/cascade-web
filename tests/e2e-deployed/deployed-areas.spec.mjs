// CAS-1711: real-site cases for every app area (testing point 3: the DEPLOYED staging site, its real database, real email).
// One new person signs up once (serial group, shared page); then each test below is ONE case from qa/cases/real-areas.yaml and
// reports on its own (Playwright JSON -> ci/qa_report.py --report, per CAS-1710). A failing case does not stop the others.
//
// Rules (ticket): fresh lee+ address per run (never lee+c1, never production); steps that need to read email are
// SKIPPED when the MS_* secrets are missing and recorded Blocked by the workflow, never passed; the build-stamp check
// (REAL-020) is its own case and no other case depends on it; waits are on settled states, no fixed sleeps; 390x844.
//
// Keep this current: a ticket that changes a screen, menu item or tutorial used below updates the case in the same commit.
import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { OTP_RE } from "./otp.mjs";
import { recordVerify, expectMembershipClosed } from "./signup-diag.mjs";
import { stateFile, loadState, saveState, clearState } from "./area-state.mjs";
import { decideAlertOutput, eligibleRows, readEvidence, workflowOnMain } from "./alert-output.mjs";
import { allowanceError, allowanceCall, waitForCodeBox, recordOtpCall, codesLine } from "./allowance.mjs";

const URL_ = (process.env.DEPLOYED_URL || "https://cascade-web-3x1.pages.dev/").replace(/\/?$/, "/");
const ENV_ = process.env.DEPLOYED_ENV || "staging";
const EXPECTED_COMMIT = (process.env.EXPECTED_COMMIT || "").trim();
const PROMO = process.env.PROMO_CODE || "CASCADEFRIENDS";
const MS = ["MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET"];
const emailBlocked = MS.some(k => !process.env[k]);
// Fresh address each run (plus-addressing delivers to the same mailbox). Never lee+c1, never a production address.
const RUN_ID = Date.now().toString(36);
let AREAS_EMAIL = `lee+cqa-areas-${RUN_ID}@codynamics.com.au`;   // CAS-2268: replaced by the first worker's address when a later worker takes over
const STATE = stateFile();
const ACTION_TIMEOUT = 30_000;   // CAS-2268: one stuck click/fill fails in 30 s (named in the error), not at the 5 minute test limit
const TUTORIAL_TIMEOUT = 90_000;
// CAS-2186: every sign-in code request this spec makes, counted for the end-of-run line and checked for the provider's
// daily allowance being used up (then stop at once and say so; the workflow records the cases Blocked).
const otpCalls = [];

function admin(){
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed to create and clean up the test account");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
/** Delete this run's account (and any left by earlier areas runs that are over an hour old). */
async function cleanUp(){
  const a = admin();
  for(let p = 1; p <= 20; p++){
    const { data, error } = await a.auth.admin.listUsers({ page: p, perPage: 200 });
    if(error) throw new Error(`clean-up: listUsers failed: ${error.message}`);
    for(const u of data.users){
      const e = (u.email || "").toLowerCase();
      if(!/^lee\+cqa-areas-[a-z0-9]+@codynamics\.com\.au$/.test(e)) continue;
      const old = Date.now() - Date.parse(u.created_at || 0) > 60 * 60_000;
      if(e === AREAS_EMAIL.toLowerCase() || old) await a.auth.admin.deleteUser(u.id);
    }
    if(data.users.length < 200) break;
  }
}
async function fallbackCode(){
  const { data, error } = await admin().auth.admin.generateLink({ type: "magiclink", email: AREAS_EMAIL });
  if(error) throw new Error(`fallback code failed: ${error.message}`);
  return data.properties.email_otp;
}
async function graphToken(){
  const body = new URLSearchParams({ client_id: process.env.MS_CLIENT_ID, client_secret: process.env.MS_CLIENT_SECRET,
    scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" });
  const r = await fetch(`https://login.microsoftonline.com/${process.env.MS_TENANT_ID}/oauth2/v2.0/token`, { method: "POST", body });
  if(!r.ok) throw new Error(`Microsoft Graph token request failed (${r.status})`);
  return (await r.json()).access_token;
}
/** The sign-in code from the real email to AREAS_EMAIL, received after `since`. Reads the body (the subject is fixed, CAS-1757). */
async function readCode(since){
  const token = await graphToken();
  const mailbox = process.env.MS_MAILBOX || "lee@codynamics.com.au";
  const deadline = Date.now() + 2 * 60_000;
  const sinceIso = new Date(since - 5_000).toISOString();
  while(Date.now() < deadline){
    const hit = allowanceCall(otpCalls);
    if(hit) throw allowanceError(hit);
    const q = `$filter=receivedDateTime ge ${sinceIso}&$orderby=receivedDateTime desc&$top=25&$select=subject,toRecipients,body`;
    const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages?${q}`, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
    if(!r.ok) throw new Error(`Microsoft Graph mailbox read failed (${r.status})`);
    const msg = (await r.json()).value.find(m => (m.toRecipients || []).some(t => (t.emailAddress.address || "").toLowerCase() === AREAS_EMAIL.toLowerCase()));
    const m = msg && /sign-in code/i.test(msg.subject || "") && OTP_RE.exec((msg.body && msg.body.content) || "");
    if(m) return m[1];
    await new Promise(res => setTimeout(res, 5_000));   // polling a real mailbox, not waiting on a screen
  }
  throw new Error(`EMAIL: no sign-in email reached ${AREAS_EMAIL} within 2 minutes`);
}

// ---- helpers -----------------------------------------------------------------------------------------------
const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
/** Back to the plain Watch listing: dismiss any tour, close every open screen/sheet, then Watch. */
async function toWatch(page){
  for(let i = 0; i < 8; i++){
    if(await page.locator("#tutScrim.open").count()){
      await page.locator("#tutSkipBtn").click();
      if(await page.locator("#tutScrim.open").count()) await page.locator("#tutNextBtn").click();
      await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);
    }
    const back = page.locator(".uscreen.open .osback:visible, #oafScreen.open .osback:visible, #onbStep.open .osback:visible, .uscreen.open .donebtn:visible, .modal.open .donebtn:visible").last();
    if(!(await back.count())) break;
    await back.click();
    await frames(page);
  }
  await page.locator("#moviesBtn").click();
  await expect(page.locator("#findScreen.open, #movingScreen.open, #agentsScreen.open")).toHaveCount(0);
  await expect.poll(() => page.locator("#groups .card, #groups .stub").count()).toBeGreaterThan(0);
}
async function openMenu(page, label){
  await toWatch(page);
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: label }).click();
}
const visibleText = (page, sel) => page.locator(sel).first().innerText();

/** CAS-2320: the alert checks above only prove the settings. This one observes what the SCHEDULED staging alerts wrote (read-only).
 * Never run (alerts-staging.yml not on main) -> skipped with a BLOCKED reason (recorded Blocked per case, smoke stays green);
 * ran + output -> pass; ran + no output in 7 days -> fail. The email body itself is not read back here. */
async function scheduledAlertOutput(kind){
  const onMain = workflowOnMain();
  let rows = [], devices = new Set();
  if(onMain){
    const ev = await readEvidence(admin());
    rows = eligibleRows(kind, ev.rows, ev.emailByUser, ev.prefs);
    devices = ev.devices;
  }
  const d = decideAlertOutput(kind, { onMain, rows, devices });
  test.skip(d.state === "blocked", d.reason);
  expect(d.state, d.reason).toBe("pass");
}

// CAS-2268: NOT serial. A failed area is that area's own failure and the later areas still run. Playwright restarts the
// worker after a failure, so the one signed-in account is handed on through area-state.mjs (one sign-up, one set of codes).
// Order is still file order (one worker, not fully parallel): banners before any tutorial, REAL-999 last.
test.describe("real site: every app area", () => {
  test.setTimeout(5 * 60_000);
  let page, context, ownHost;
  const problems = [];
  let listsAtStart = "";
  let finished = false;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(10 * 60_000);
    const prior = loadState(STATE);
    if(prior && prior.signupError) throw new Error(prior.signupError);   // sign-up failed once: no account, never try again
    context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", ...(prior ? { storageState: prior.storage } : {}) });
    context.setDefaultTimeout(ACTION_TIMEOUT);
    page = await context.newPage();
    if(prior){ AREAS_EMAIL = prior.email; problems.push(...prior.problems); otpCalls.push(...prior.otpCalls); listsAtStart = prior.listsAtStart; }
    ownHost = new URL(URL_).host;
    const supaHost = (() => { try{ return new URL(process.env.SUPABASE_URL || "").host; }catch(e){ return ""; } })();
    const mine = u => { try{ const h = new URL(u).host; return h === ownHost || (supaHost && h === supaHost); }catch(e){ return false; } };
    // CAS-2409: diagnostics only. Every page error, and every failed/aborted/>=400 request to the site's own hosts, is
    // printed with the URL (no query string), method, status or failure reason, page URL and test step. It never touches
    // `problems`, so what REAL-999 passes or fails on is unchanged.
    const diag = (kind, r, extra) => {
      let u = "?", m = "?"; try{ const x = new URL(r.url()); u = x.origin + x.pathname; m = r.method(); }catch(e){}
      let step = "?"; try{ step = test.info().title; }catch(e){}
      let at = "?"; try{ at = page.url().split(/[?#]/)[0]; }catch(e){}
      console.log(`[CAS-2409 diag] ${kind} ${m} ${u} ${extra} | page=${at} | step=${step} | t=${new Date().toISOString()}`);
    };
    page.on("pageerror", e => {
      problems.push(`page error: ${String(e).slice(0, 200)}`);
      let step = "?"; try{ step = test.info().title; }catch(x){}
      let at = "?"; try{ at = page.url().split(/[?#]/)[0]; }catch(x){}
      console.log(`[CAS-2409 diag] pageerror ${String(e).replace(/\?[^\s]*/g, "?…").slice(0, 160)} | page=${at} | step=${step} | t=${new Date().toISOString()}`);
    });
    page.on("requestfailed", r => { if(mine(r.url())) diag("requestfailed", r, `reason=${(r.failure() || {}).errorText || "?"} navigationRequest=${r.isNavigationRequest()}`); });
    page.on("response", r => { if(r.status() >= 400 && mine(r.url())) diag("response", r.request(), `status=${r.status()}`); });
    page.on("response", async r => {
      if(r.request().method() === "POST" && /\/auth\/v1\/otp/.test(r.url())){
        let body = null; try{ body = await r.json(); }catch(e){}
        recordOtpCall(otpCalls, r.status(), body);
      }
    });
    page.on("requestfailed", r => { const t = (r.failure() || {}).errorText || ""; if(mine(r.url()) && !/ERR_ABORTED|cancelled/i.test(t)) problems.push(`request failed: ${new URL(r.url()).pathname} ${t}`); });
    if(prior){
      await page.goto(URL_);
      await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
      await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.status === "signed-in", null, { timeout: 60_000 });
      await expect.poll(() => page.locator("#groups .card, #groups .stub").count(), { message: "RESUME: the signed-in account shows no list after a restart", timeout: 60_000 }).toBeGreaterThan(0);
      return;
    }
    try{
    await cleanUp();
    await page.goto(URL_);
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector("#oafScreen.open") || document.querySelector("#splashCta"));
    if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))) await page.locator("#splashCta").click();
    const cta = page.locator("#oafCta");
    await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");
    await cta.click();
    await expect(page.locator("#oafInner .osh")).toHaveText("Who watches movies with you?");
    await page.locator('.agetile[data-val="18plus"]').click();
    await cta.click();
    await expect(page.locator("#oafSvcStores")).toBeVisible();
    for(let i = 0; i < 20; i++){
      if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))) break;
      const st = await page.evaluate(() => oafStep).catch(() => null);
      if(st === "favourites" && await page.evaluate(() => oafFavCount() === 0)) await page.locator("#oafFavGrid .favcell .favtoggle").first().click();
      else if(st === "topSvc") await page.locator("#oafTopSvcOpts .chip").first().click();
      await cta.click();
      // CAS-1808: wait for the next setup step OR the sign-up screen. The old `.first()` locator picked #oafScreen
      // even while it was closing (hidden) with #membScreen.open already matching, and timed out.
      await page.waitForFunction(() => {
        const o = document.querySelector("#oafScreen");
        return !!document.querySelector("#membScreen.open") || !!(o && o.classList.contains("open") && !o.hasAttribute("data-busy"));
      }, null, { timeout: 20_000 });
    }
    await expect(page.locator("#membScreen.open")).toBeVisible();
    await page.locator("#membEmail").fill(AREAS_EMAIL);
    await page.locator("#membPromoLink").click();
    await page.locator("#membPromoCode").fill(PROMO);
    const started = Date.now();
    await page.locator(".membcta").click();
    await waitForCodeBox(() => page.locator("#membCode").isVisible(), otpCalls, { timeoutMsg: "SIGNUP: no code box appeared" });
    // With the mailbox secrets missing the code comes from the admin API (the email itself is then unproven; the email cases skip).
    await recordVerify(page);   // CAS-2050: so a stuck sign-up says what verify answered
    await page.locator("#membCode").fill(emailBlocked ? await fallbackCode() : await readCode(started));
    await page.locator(".membcta").click();
    await expectMembershipClosed(page, emailBlocked ? "admin fallback" : "real email");
    await page.waitForFunction(() => window.CascadeAuth.status === "signed-in", null, { timeout: 60_000 });
    // CAS-2156: when the first list never appears, say which state the screen was in, and name it a sign-up failure.
    try{
      await page.waitForFunction(() => document.querySelectorAll("#groups .card, #groups .stub").length > 0, null, { timeout: 60_000 });
    }catch(e){
      const state = await page.evaluate(() => {
        const cp = window.CascadePersistence || {};
        const t = sel => { const n = document.querySelector(sel); return n ? String(n.innerText || n.textContent || "").replace(/\s+/g, " ").slice(0, 300) : "(none)"; };
        return {
          groups: t("#groups"), watchTab: typeof watchTab === "undefined" ? "?" : watchTab,
          watchMoodSel: typeof watchMoodSel === "undefined" ? "?" : JSON.stringify(watchMoodSel),
          cascadesReady: typeof cascadesReady === "undefined" ? "?" : cascadesReady,
          filmWatchReady: cp.filmWatchReady, agentFilmsReady: cp.agentFilmsReady, userPrefsReady: cp.userPrefsReady,
          fanoutListReady: cp.fanoutListReady,
        };
      }).catch(err => ({ unreadable: String(err).slice(0, 200) }));
      throw new Error(`SIGNUP: signed in but no film cards or empty state within 60 s of sign-up. Screen state: ${JSON.stringify(state)}`);
    }
    listsAtStart = await page.evaluate(() => cascades.map(c => c.name).join("|"));
    // CAS-2076: after sign-up the member LANDS in the app (onboarding is not restarted) and the guest's agent was SAVED to the account.
    expect(await page.evaluate(() => !!document.querySelector("#oafScreen.open")), "SIGNUP: onboarding restarted after the code was accepted").toBe(false);
    expect(listsAtStart.length, "SIGNUP: the new member landed with no lists").toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(async () => {
      const r = await window.CascadeAuth.client.from("cascades").select("id", { count: "exact", head: true });
      return r.error ? -1 : (r.count || 0);
    }), { message: "SIGNUP: the account has no saved cascade 30s after sign-up", timeout: 30_000, intervals: [2_000] }).toBeGreaterThan(0);
    }catch(e){
      saveState(STATE, { signupError: String((e && e.message) || e), email: AREAS_EMAIL });
      throw e;
    }
    await persist();
  });

  // The account, its session and what has been counted so far, for the next worker (see area-state.mjs).
  async function persist(){
    if(!page) return;
    saveState(STATE, { email: AREAS_EMAIL, storage: await context.storageState(), problems, otpCalls, listsAtStart });
  }
  // CAS-2268: whatever a failed area left open (menu, sheet, tutorial) is closed before the next area starts; the next
  // worker also loads a fresh page. Best effort: a stuck page must not hide the area's own failure.
  test.afterEach(async () => {
    try{ await toWatch(page); }catch(e){}
    try{ await persist(); }catch(e){}
  });

  test.afterAll(async () => {
    console.log(codesLine("areas spec", otpCalls));
    // afterAll also runs when a worker stops after a failed area; only the last area (REAL-999) or a failed sign-up ends the run.
    const st = loadState(STATE);
    if(finished || (st && st.signupError)){
      try{ await cleanUp(); }catch(e){ console.log(`[areas] clean-up failed: ${e.message}`); }
      clearState(STATE);
    }
    await context?.close();
  });

  // ---- REAL-020: the build stamp, its own case --------------------------------------------------------------
  test("REAL-020 the deployed site serves this build (version stamp)", async () => {
    let wantBuild = 0;
    try{ wantBuild = Number(JSON.parse(readFileSync("version.json", "utf8")).build) || 0; }catch(e){}
    await expect.poll(async () => {
      const r = await fetch(`${URL_}version.json?t=${Date.now()}`, { cache: "no-store" });
      const b = /build["']?\s*:\s*(\d+)/.exec(await r.text());
      return b ? Number(b[1]) : 0;
    }, { message: `DEPLOY: ${URL_} serves an older build than ${wantBuild} (${EXPECTED_COMMIT})`, timeout: 15 * 60_000, intervals: [15_000] }).toBeGreaterThanOrEqual(wantBuild);
    const env = await page.evaluate(() => window.CASCADE_CONFIG && window.CASCADE_CONFIG.ENV);
    expect(env, "ENV: CASCADE_CONFIG.ENV").toBe(ENV_);
  });

  // ---- onboarding results ------------------------------------------------------------------------------------
  test("REAL-021 Cinema releases list and the Me list made by onboarding", async () => {
    await toWatch(page);
    // CAS-1874: the list chips are rendered in .moodrow (#listChrome is intentionally empty now); Cinema releases is pinned first.
    // CAS-2407: since CAS-2395 the flag-on chip reads "All Movies" (Releases box: All Movies, All Shows).
    // CAS-2382: with the TV-shows flag on the chip is labelled by medium ("Movies", data-medium=movies); flag off it still reads "Releases".
    await expect(page.locator('.moodrow .moodchip[data-mood="releases"]')).toContainText(/^\s*(All Movies|Movies|Releases)\s*$/);
    expect(listsAtStart.length, "LISTS: the new account has no list").toBeGreaterThan(0);
  });

  test("REAL-022 no agent name is asked for or shown on the main screens", async () => {
    const banned = /name your agent|agent name|your agent is called/i;
    await toWatch(page);
    for(const [btn, screen] of [["#moviesBtn", "body"], ["#movingBtn", "#movingScreen"], ["#findBtn", "#findScreen"], ["#agentsBtn", "#agentsScreen"]]){
      await page.locator(btn).click();
      await frames(page);
      expect(await visibleText(page, screen), `agent name text on ${btn}`).not.toMatch(banned);
    }
    await toWatch(page);
  });

  // ---- tutorial banners (before any tutorial is played: a played tutorial never shows its banner again) -------
  test("REAL-030 day-one tutorial banners show on Alerts, Database and Taste and X hides one for the visit", async () => {
    await toWatch(page);
    for(const [btn, scr] of [["#movingBtn", "alerts"], ["#findBtn", "find"], ["#agentsBtn", "agent"]]){
      await page.locator(btn).click();
      await expect(page.locator(`.tutban[data-scr="${scr}"]`), `banner for ${scr}`).toBeVisible();
    }
    await page.locator("#findBtn").click();
    await page.locator('.tutban[data-scr="find"] .tutbanx').click();
    await expect(page.locator('.tutban[data-scr="find"]')).toHaveCount(0);
    await toWatch(page);
  });

  // ---- Watch, Database, Taste, Alerts -------------------------------------------------------------------------
  test("REAL-040 Watch: lists, film card, Watch On and a Watched answer", async () => {
    await toWatch(page);
    await expect(page.locator(".moodrow .moodchip").first()).toBeVisible();   // CAS-1874: was #listChrome, now empty
    const first = page.locator("#groups .card").first();
    await first.locator(".titletext").first().click();
    if(await page.locator("#filmPage.open").count()){
      await page.locator("#filmPage .fpclose button").first().click();
      await expect(page.locator("#filmPage")).not.toHaveClass(/open/);
    }
    await first.locator(".ctl.watch").click();
    await page.locator(".cpop .cseg .cl").first().click();
    await expect.poll(() => page.evaluate(() => watched.size), { timeout: 15_000 }).toBeGreaterThan(0);
  });

  // CAS-2384: SHOWS-008. The shows flag (app_config.shows_enabled) is site-wide on staging and is NOT changed here; when it
  // is off the case is skipped with a BLOCKED reason (recorded Blocked by the workflow, never Pass).
  test("SHOWS-008 Shows on the deployed staging site: a Shows list, a show card and its progress", async () => {
    await toWatch(page);
    const flagOn = await page.waitForFunction(() => typeof SHOWS_ENABLED !== "undefined" && SHOWS_ENABLED === true && SHOWS.length > 0, null, { timeout: 30_000 }).then(() => true, () => false);
    test.skip(!flagOn, "BLOCKED: shows_enabled is off (or the shows catalogue did not load) on the staging site; turn the flag on in app_config to run SHOWS-008");
    // The Shows list: Releases - Shows, chosen from the Watch top.
    const chip = page.locator('.moodchip[data-mood="releases_shows"]');
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.locator("#groups .card.show").count(), { message: "SHOWS: the Shows list lists no show cards", timeout: 30_000 }).toBeGreaterThan(0);
    expect(await page.locator("#groups .card:not(.show)").count(), "SHOWS: the Shows list holds film cards").toBe(0);
    // The show card, then its progress.
    const card = page.locator("#groups .card.show").first();
    const id = (await card.getAttribute("id") || "").replace(/^card-/, "");
    expect(id, "SHOWS: the show card has no show id").toMatch(/^tv:/);
    await card.locator(".titletext").first().click();
    if(await page.locator("#filmPage.open").count()){
      await page.locator("#filmPage .fpclose button").first().click();
      await expect(page.locator("#filmPage")).not.toHaveClass(/open/);
    }
    await card.locator(".ctl.showprog").click();
    await page.locator('.cpop .cseg[data-key="up_to_date"]').click();
    await expect.poll(() => page.evaluate(sid => (showProgress.get(sid) || {}).state, id), { timeout: 15_000 }).toBe("up_to_date");
    // Saved on the account (a row in show_progress), then still there after a reload.
    await expect.poll(() => page.evaluate(async sid => {
      const r = await window.CascadeAuth.client.from("show_progress").select("state").eq("show_id", sid);
      return r.error ? "error: " + r.error.message : ((r.data || [])[0] || {}).state || "none";
    }, id), { message: "SHOWS: the progress was not saved to the account", timeout: 30_000, intervals: [2_000] }).toBe("up_to_date");
    await page.reload();
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.status === "signed-in", null, { timeout: 60_000 });
    await expect.poll(() => page.evaluate(sid => typeof showProgress !== "undefined" && (showProgress.get(sid) || {}).state, id),
      { message: "SHOWS: the progress is gone after a reload", timeout: 60_000 }).toBe("up_to_date");
  });

  test("REAL-050 Database: the whole catalogue is searchable", async () => {
    await toWatch(page);
    await page.locator("#findBtn").click();
    const box = page.locator("#findSearchInput");
    await expect(box).toBeVisible();
    const title = await page.evaluate(() => MOVIES[0].title);
    await box.fill(title);
    await box.press("Enter");   // CAS-1890: the Database search runs on submit (Enter / Search), not on typing
    await expect(page.locator("#findBody")).toContainText(title);
    await toWatch(page);
  });

  test("REAL-060 Taste: the Taste screen opens for an account that has rated a film", async () => {
    await toWatch(page);
    await page.locator("#agentsBtn").click();
    await expect(page.locator("#agentsScreen")).toHaveClass(/open/);
    await expect(page.locator("#agentsBody")).not.toBeEmpty();
    await toWatch(page);
  });

  test("REAL-070 Alerts in the app: the Alerts screen opens and in-app alerts can be switched", async () => {
    await toWatch(page);
    await page.locator("#movingBtn").click();
    await expect(page.locator("#movingScreen")).toHaveClass(/open/);
    await expect(page.locator("#movingBody")).not.toBeEmpty();
    await openMenu(page, "Settings");
    await page.locator("#settingsScreen .urow", { hasText: "Notification Settings" }).click();
    const before = await page.evaluate(() => notifyPrefs.inApp);
    const toggle = page.locator("#notifyScreen .bigtoggle", { hasText: "Allow in-app notifications" });
    await toggle.click();
    await expect.poll(() => page.evaluate(() => notifyPrefs.inApp)).toBe(!before);
    await toggle.click();
    await expect.poll(() => page.evaluate(() => notifyPrefs.inApp)).toBe(before);
    await toWatch(page);
  });

  test("REAL-070 Alerts in the app: the scheduled staging find phase wrote an alert row (observed, read-only)", async () => {
    await scheduledAlertOutput("inapp");
  });

  test("REAL-071 Alerts by email: the setting saves; the alert email itself needs the mailbox", async () => {
    test.skip(emailBlocked, "BLOCKED: MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET are missing (CAS-1574), so email cannot be read");
    await openMenu(page, "Settings");
    await page.locator("#settingsScreen .urow", { hasText: "Notification Settings" }).click();
    const row = page.locator("#notifyScreen .bigtoggle", { hasText: "Send me alerts by email" });
    await expect(row).toBeVisible();
    const before = await page.evaluate(() => notifyPrefs.emailOn);
    await row.click();
    await expect.poll(() => page.evaluate(() => notifyPrefs.emailOn)).toBe(!before);
    await row.click();
    await toWatch(page);
  });

  test("REAL-072 Alerts by push: Notification Settings offers the push setting", async () => {
    await openMenu(page, "Settings");
    await page.locator("#settingsScreen .urow", { hasText: "Notification Settings" }).click();
    await expect(page.locator("#notifyBody")).toContainText(/push|notification/i);
    await toWatch(page);
  });

  test("REAL-071 Alerts by email: the scheduled staging email phase stamped an alert row (observed, read-only)", async () => {
    await scheduledAlertOutput("email");
  });

  test("REAL-072 Alerts by push: the scheduled staging push phase stamped an alert row (observed, read-only)", async () => {
    await scheduledAlertOutput("push");
  });

  // ---- invites -----------------------------------------------------------------------------------------------
  test("REAL-080 Invite a friend: the invite sheet opens for a film and cancels without sending", async () => {
    await toWatch(page);
    await page.evaluate(() => openFilmInvite(MOVIES[0].tmdb_id));
    await expect(page.locator("#filmInvite")).toHaveClass(/open/);
    await expect(page.locator("#filmInviteBody")).toContainText("Invite");
    await page.locator("#filmInviteClose").click();
    await expect(page.locator("#filmInvite")).not.toHaveClass(/open/);
  });

  // ---- menu items ---------------------------------------------------------------------------------------------
  const MENU = [
    ["REAL-090", "m-account", "Account", "#accountScreen", "Account"],
    ["REAL-091", "m-friends", "Friends", "#friendsScreen", "Friends"],
    ["REAL-092", "m-invites", "Movie Invites", "#invitesScreen", "Invite"],
    ["REAL-093", "m-services", "My Streaming Services", "#onbStep", "services"],
    ["REAL-094", "m-settings", "Settings", "#settingsScreen", "Notification Settings"],
    ["REAL-095", "m-analysis", "Streaming Analysis", "#svcAnalysis", "Streaming"],
    ["REAL-096", "m-tutorials", "Tutorials", "#tutorialsScreen", "Watch"],
    ["REAL-097", "m-recommend", "Recommend Cascade", "#recommend", "Recommend"],
    ["REAL-098", "m-help", "Help", "#helpScreen", "Help"],
    ["REAL-099", "m-about", "About", "#aboutScreen", "Build"],
  ];
  for(const [id, area, label, screen, text] of MENU){
    test(`${id} Menu: ${label} opens and shows its content (${area})`, async () => {
      await openMenu(page, label);
      const el = page.locator(screen);
      await expect(el).toHaveClass(/open/);
      await expect(el).toContainText(new RegExp(text, "i"));
      await toWatch(page);
    });
  }

  // ---- tutorials (played from the Tutorials screen, stepping to the end) ----------------------------------------
  const TUTS = [["REAL-100", "tut-lists", "Lists"], ["REAL-101", "tut-alerts", "Alerts"], ["REAL-102", "tut-database", "Database"],
                ["REAL-103", "tut-agent", "Taste"], ["REAL-104", "tut-invite", "Invite a friend"], ["REAL-105", "watch-tut", "Introduction to Cascade"]];
  for(const [id, area, name] of TUTS){
    test(`${id} Tutorial: ${name} plays to its last step (${area})`, async () => {
      test.setTimeout(TUTORIAL_TIMEOUT * 2);
      await openMenu(page, "Tutorials");
      await page.locator("#tutorialsScreen .tutrow", { has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) }).click();
      await expect(page.locator("#tutScrim")).toHaveClass(/open/, { timeout: 30_000 });
      let steps = 0;
      while(await page.locator("#tutScrim.open").count() && steps < 40){
        await page.locator("#tutNextBtn").click({ timeout: 20_000 }).catch(() => {});
        steps++;
        await frames(page);
      }
      await expect(page.locator("#tutScrim"), `TUTORIAL: ${name} still open after ${steps} steps`).not.toHaveClass(/open/);
      expect(steps, "TUTORIAL: it had no steps").toBeGreaterThan(0);
      await toWatch(page);
    });
  }

  // ---- first days ---------------------------------------------------------------------------------------------
  test("REAL-110 Early account days: a day-0 account shows an honest, error-free Alerts screen", async () => {
    await toWatch(page);
    await page.locator("#movingBtn").click();
    await expect(page.locator("#movingBody")).not.toContainText(/undefined|NaN/);
    await toWatch(page);
  });

  // ---- CAS-2360: Sign in with an email that has no account --------------------------------------------------
  test("REAL-111 Sign in with an email that has no account says so, requests no code, and Sign up instead opens sign-up with the email", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    ctx.setDefaultTimeout(ACTION_TIMEOUT);
    const p = await ctx.newPage();
    const otpRequests = [];
    p.on("response", r => { if(/\/auth\/v1\/otp/.test(r.url()) && r.ok()) otpRequests.push(r.url()); });   // CAS-2362: a refused (422 otp_disabled) request sends no code; only a successful one does
    try{
      const noAccount = `lee+cqa-noacct-${RUN_ID}@codynamics.com.au`;
      await p.goto(URL_);
      await p.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
      await p.locator("#splashLogin").click();
      await p.locator("#authEmail").fill(noAccount);
      await p.locator("#authContinue").click();
      await expect(p.locator("#authMsg")).toContainText("There's no Cascade account for this email.", { timeout: 3_000 });
      await expect(p.locator("#authSignUpInstead")).toBeVisible({ timeout: 3_000 });
      expect(otpRequests, "no sign-in code is requested for an email with no account").toEqual([]);
      await p.locator("#authSignUpInstead").click();
      await expect(p.locator("#membScreen.open")).toBeVisible();
      await expect(p.locator("#membEmail")).toHaveValue(noAccount);
    } finally { await ctx.close(); }
  });

  test("REAL-999 no page errors or failed requests to the site's own hosts during the area cases", async () => {
    finished = true;
    expect(problems, `ERRORS on the deployed site:\n${problems.join("\n")}`).toEqual([]);
  });
});
