// CAS-1574: the real-user check. One person, on the DEPLOYED site, against that environment's real database and
// real email: sign up with a promo code, read the sign-in code (OTP_LENGTH digits) from the real email, do first-run setup, use the
// core features once each, sign out, sign back in, and see the same things. Then delete the account.
//
// Inputs (env): DEPLOYED_URL, DEPLOYED_ENV (staging), EXPECTED_COMMIT, QA_EMAIL, PROMO_CODE,
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (clean-up; and the degraded code fallback when the mailbox is not set up),
//   MS_TENANT_ID + MS_CLIENT_ID + MS_CLIENT_SECRET + MS_MAILBOX (read the real email via Microsoft Graph).
// Missing MS_* secrets: the email checks are reported Blocked (not Fail) and the rest still runs, with the code taken
// through the admin API instead. smoke-result.json records which.
//
// Keep this spec current: any ticket that changes sign-up, onboarding, first-run setup or the features in step 5
// below updates it in the same commit (see README.md).
import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync } from "node:fs";
import { OTP_LENGTH, OTP_RE } from "./otp.mjs";
import { recordVerify, expectMembershipClosed } from "./signup-diag.mjs";
import { ALLOWANCE_MARK, allowanceCall, allowanceError, waitForCodeBox, recordOtpCall, codesLine } from "./allowance.mjs";

const URL_ = (process.env.DEPLOYED_URL || "https://cascade-web-3x1.pages.dev/").replace(/\/?$/, "/");
const ENV_ = process.env.DEPLOYED_ENV || "staging";
const EXPECTED_COMMIT = (process.env.EXPECTED_COMMIT || "").trim();
// CAS-1907: a fresh plus-address per CI run (same mailbox, so the Graph read is unchanged) keeps one run's sends from
// counting against the per-address resend cooldown of an earlier run. Local runs and runs without a run id keep the base address.
const QA_BASE_EMAIL = process.env.QA_EMAIL || "lee+CascadeQA@codynamics.com.au";
const QA_EMAIL = process.env.GITHUB_RUN_ID ? QA_BASE_EMAIL.replace("@", `-r${process.env.GITHUB_RUN_ID}@`) : QA_BASE_EMAIL;
const PROMO = process.env.PROMO_CODE || "CASCADEFRIENDS";
const SENDER = { staging: "Cascade Staging", production: "Cascade" }[ENV_];
const FROM_ADDR = "alerts@cascademovies.com";
const MS = ["MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET"];
const missingMs = MS.filter(k => !process.env[k]);
const emailBlocked = missingMs.length > 0;
const MAILBOX = process.env.MS_MAILBOX || "lee@codynamics.com.au";
const results = { env: ENV_, url: URL_, emailBlocked, missingSecrets: missingMs, emailChecks: "not run", steps: [] };

// CAS-1907: every sign-in code request the site makes (POST /auth/v1/otp), with the status Supabase answered. When no
// email arrives this says why: HTTP 429 over_email_send_rate_limit = rate-limited, never sent; HTTP 200 = accepted, so
// it is a delivery problem. The app shows the code box on a 429 too (CAS-1242), so the box alone proves nothing.
const otpCalls = [];
function otpSummary(){
  if(!otpCalls.length) return "no code request was seen from the site";
  return otpCalls.map(c => `${c.at} HTTP ${c.status}${c.code ? " " + c.code : ""}`).join("; ");
}
function noEmailCause(){
  const last = otpCalls[otpCalls.length - 1];
  if(!last) return "no code request reached Supabase";
  if(last.status === 429) return `RATE-LIMITED: Supabase refused the code request (HTTP 429${last.code ? " " + last.code : ""}), so no email was sent`;
  if(last.status >= 400) return `SEND FAILED: Supabase answered the code request with HTTP ${last.status}${last.code ? " " + last.code : ""}`;
  return `NOT DELIVERED: Supabase accepted the code request (HTTP ${last.status}) but no email reached the mailbox`;
}

// CAS-2186: the email provider's daily allowance can run out. When a code request is refused for it, stop at once (no 60s
// code-box wait, no 8-minute email wait), say EMAIL ALLOWANCE USED UP, and let the workflow record the cases Blocked.
function noteAllowance(e){
  if(e && String(e.message).startsWith(ALLOWANCE_MARK)){ results.allowanceUsedUp = true; results.emailChecks = "Blocked: " + ALLOWANCE_MARK; }
  return e;
}
function allowanceGuard(){
  const hit = allowanceCall(otpCalls);
  if(hit) throw noteAllowance(allowanceError(hit));
}
async function codeBox(page, selector, timeoutMsg){
  try{ await waitForCodeBox(() => page.locator(selector).isVisible(), otpCalls, { timeoutMsg }); }
  catch(e){ throw noteAllowance(e); }
}
/** Every sign-in code request any page of this file makes (POST /auth/v1/otp), counted and checked for the allowance. */
function watchOtp(page){
  page.on("response", async r => {
    if(r.request().method() === "POST" && /\/auth\/v1\/otp/.test(r.url())){
      let body = null; try{ body = await r.json(); }catch(e){}
      recordOtpCall(otpCalls, r.status(), body);
    }
  });
}

function step(name){ results.steps.push(name); console.log(`[smoke] ${name}`); }
function finish(){ try{ writeFileSync("smoke-result.json", JSON.stringify(results, null, 1)); }catch(e){} }

function admin(){
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (GitHub environment secrets) are needed to clean up the test account");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

/** Delete the QA account (and what it created) if it exists. Runs before and after the run. */
async function cleanUp(email = QA_EMAIL){
  const a = admin();
  for(let p = 1; p <= 20; p++){
    const { data, error } = await a.auth.admin.listUsers({ page: p, perPage: 200 });
    if(error) throw new Error(`clean-up: listUsers failed: ${error.message}`);
    const u = data.users.find(x => (x.email || "").toLowerCase() === email.toLowerCase());
    if(u){
      const del = await a.auth.admin.deleteUser(u.id);
      if(del.error) throw new Error(`clean-up: deleteUser failed: ${del.error.message}`);
      return true;
    }
    if(data.users.length < 200) break;
  }
  return false;
}

/**
 * CAS-2180: staging accounts this smoke leaves behind (a failed run skips its in-test clean-up, and the -signoutA/-signoutB
 * ones were easy to miss) each carry thousands of agent_films rows that slow every nightly find. Delete (1) every account
 * of THIS run, i.e. lee+cascadeqa-r<this run id>... in any suffix, even when the run failed, and (2) any lee+cascadeqa-r*
 * account older than one day. STAGING ONLY; no other account is ever matched (exact lee+cascadeqa-r prefix).
 */
const STALE_QA_RE = /^lee\+cascadeqa-r\d+/i;
function qaAccountsToDelete(users, runId, now = Date.now()){
  const mine = runId ? new RegExp(`^lee\\+cascadeqa-r${String(runId).replace(/\D/g, "")}(?!\\d)`, "i") : null;
  return users.filter(u => {
    const e = u.email || "";
    if(!STALE_QA_RE.test(e)) return false;
    if(mine && mine.test(e)) return true;
    return now - Date.parse(u.created_at || 0) > 24 * 3600 * 1000;
  });
}
async function sweepQaAccounts(){
  if(ENV_ !== "staging") throw new Error(`sweepQaAccounts: refused, environment is "${ENV_}", staging only`);
  const a = admin();
  const all = [];
  for(let p = 1; p <= 50; p++){
    const { data, error } = await a.auth.admin.listUsers({ page: p, perPage: 200 });
    if(error) throw new Error(`sweep: listUsers failed: ${error.message}`);
    all.push(...data.users);
    if(data.users.length < 200) break;
  }
  let removed = 0;
  for(const u of qaAccountsToDelete(all, process.env.GITHUB_RUN_ID)){
    const del = await a.auth.admin.deleteUser(u.id);
    if(del.error) throw new Error(`sweep: deleteUser failed: ${del.error.message}`);
    removed++;
  }
  console.log(`[smoke] swept ${removed} lee+cascadeqa-r* staging account(s)`);
  return removed;
}
test.afterAll(async () => {
  console.log(codesLine("smoke spec", otpCalls));
  try{ await sweepQaAccounts(); }catch(e){ console.log(`[smoke] sweep failed: ${e.message}`); }
});

/**
 * CAS-2145: test sign-ups leaked promo redemptions (CASCADEFRIENDS reached 24 of max_uses 25 on staging, all by lee+ test
 * accounts), so the next sign-up was refused and no code box appeared. Remove the redemption rows of every lee+ test
 * account. STAGING ONLY; max_uses is left alone and its enforcement stays tested elsewhere.
 */
async function purgeTestRedemptions(){
  if(ENV_ !== "staging") throw new Error(`purgeTestRedemptions: refused, environment is "${ENV_}", staging only`);
  const a = admin();
  const ids = [];
  for(let p = 1; p <= 50; p++){
    const { data, error } = await a.auth.admin.listUsers({ page: p, perPage: 200 });
    if(error) throw new Error(`purge: listUsers failed: ${error.message}`);
    for(const u of data.users) if(/^lee\+/i.test(u.email || "")) ids.push(u.id);
    if(data.users.length < 200) break;
  }
  let removed = 0;
  for(let i = 0; i < ids.length; i += 100){
    const { data, error } = await a.from("promo_redemptions").delete().in("user_id", ids.slice(i, i + 100)).select("user_id");
    if(error) throw new Error(`purge: delete promo_redemptions failed: ${error.message}`);
    removed += (data || []).length;
  }
  console.log(`[smoke] purged ${removed} promo redemption(s) of lee+ test accounts`);
  return removed;
}

async function graphToken(){
  const body = new URLSearchParams({ client_id: process.env.MS_CLIENT_ID, client_secret: process.env.MS_CLIENT_SECRET,
    scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" });
  const r = await fetch(`https://login.microsoftonline.com/${process.env.MS_TENANT_ID}/oauth2/v2.0/token`, { method: "POST", body });
  if(!r.ok) throw new Error(`Microsoft Graph token request failed (${r.status}) - check MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET`);
  return (await r.json()).access_token;
}

// CAS-2068: where the time went. Each Received header is one mail hop ("from A by B ...; <date>"); the topmost is the
// last hop (the mailbox's own side). Listed oldest first, each with the seconds since the previous hop, so the summary
// shows whether the delay sat before SES handed it on or inside Microsoft 365's inbound path.
function hopSummary(msg){
  const hdrs = (msg.internetMessageHeaders || []).filter(h => /^received$/i.test(h.name));
  const hops = hdrs.map(h => {
    const v = String(h.value || "").replace(/\s+/g, " ");
    const t = Date.parse(v.slice(v.lastIndexOf(";") + 1).trim());
    const by = /\bby ([^\s;]+)/i.exec(v);
    const from = /\bfrom ([^\s;]+)/i.exec(v);
    return { from: from ? from[1] : "?", by: by ? by[1] : "?", t };
  }).filter(h => !Number.isNaN(h.t)).reverse();
  if(!hops.length) return "hop times unavailable (no Received headers with a date)";
  return hops.map((h, i) => `${h.from} -> ${h.by} ${new Date(h.t).toISOString().slice(11, 19)}Z${i ? ` (+${Math.round((h.t - hops[i - 1].t) / 1000)}s)` : ""}`).join("; ");
}

/**
 * Wait up to 2 minutes for the sign-in email to QA_EMAIL received after `since`. Reads nothing else; logs only the subject.
 * The 2-minute limit is the check. CAS-2068: when it passes, keep looking for up to 6 more minutes only to say why it
 * failed - LATE (arrived after Ns, with the hop times) or NOT DELIVERED (never arrived). Both still fail the test.
 */
async function readSignInEmail(since, email = QA_EMAIL){
  allowanceGuard();
  const token = await graphToken();
  const limitAt = Date.now() + 2 * 60_000;
  const deadline = limitAt + 6 * 60_000;
  const sinceIso = new Date(since - 5_000).toISOString();
  while(Date.now() < deadline){
    allowanceGuard();
    const q = `$filter=receivedDateTime ge ${sinceIso}&$orderby=receivedDateTime desc&$top=25&$select=subject,from,toRecipients,receivedDateTime,body,internetMessageHeaders`;
    const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(MAILBOX)}/messages?${q}`,
      { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
    if(!r.ok) throw new Error(`Microsoft Graph mailbox read failed (${r.status}) - check the Mail.Read permission and the application access policy`);
    const msg = (await r.json()).value.find(m => (m.toRecipients || []).some(t => (t.emailAddress.address || "").toLowerCase() === email.toLowerCase()));
    if(msg){
      const hops = hopSummary(msg);
      const arrivedAfter = Math.round((Date.parse(msg.receivedDateTime) - since) / 1000);
      results.emailArrivedAfterSeconds = arrivedAfter;
      results.emailHops = hops;
      console.log(`[smoke] email arrived ${arrivedAfter}s after the code request; hops: ${hops}`);
      if(Date.now() > limitAt){ results.emailChecks = "Fail: LATE"; throw new Error(`EMAIL: sign-in email to ${QA_EMAIL} was LATE (arrived after ${arrivedAfter}s, limit 120s) - ${noEmailCause().replace(/^NOT DELIVERED/, "accepted by Supabase")}. Hops: ${hops} (code requests this run: ${otpSummary()})`); }
      return msg;
    }
    await new Promise(res => setTimeout(res, 5_000));
  }
  results.emailChecks = "Fail: NOT DELIVERED";
  throw new Error(`EMAIL: no sign-in email reached ${QA_EMAIL} within 2 minutes of asking for the code, nor in the 6 minutes after - ${noEmailCause()} (code requests this run: ${otpSummary()})`);
}

function checkEmail(msg){
  const addr = (msg.from && msg.from.emailAddress) || {};
  console.log(`[smoke] email subject: ${msg.subject}`);
  expect(addr.address && addr.address.toLowerCase(), `EMAIL: sender address was ${addr.address}, expected ${FROM_ADDR}`).toBe(FROM_ADDR);
  expect(addr.name, `EMAIL: sender name was "${addr.name}", expected "${SENDER}"`).toBe(SENDER);
  // CAS-1757: the subject is the fixed "Your Cascade sign-in code" (the code itself is in the body, CAS-1752: 8 digits).
  // CAS-1771/1772: staging mail carries a "[Staging] " prefix; production mail must never carry it.
  const wantSubject = ENV_ === "staging" ? "[Staging] Your Cascade sign-in code" : "Your Cascade sign-in code";
  expect(msg.subject, `EMAIL: subject was "${msg.subject}", expected "${wantSubject}"`).toBe(wantSubject);
  expect(/\[Staging\]/i.test(msg.subject || ""), `EMAIL: the [Staging] prefix must appear on staging only (env ${ENV_})`).toBe(ENV_ === "staging");
  const body = (msg.body && msg.body.content) || "";
  const m = OTP_RE.exec(body);
  expect(m, `EMAIL: the body does not contain a ${OTP_LENGTH}-digit sign-in code`).not.toBeNull();
  expect(/https?:\/\/\S*(confirm|verify|token|auth\/v1)/i.test(body),
    "EMAIL: the body holds a confirmation link - the site sent a confirm-your-email link instead of a code").toBe(false);
  return m[1];
}

async function fallbackCode(email = QA_EMAIL){
  // DEGRADED (mailbox secrets missing): the admin API mints a code, which skips the email system. Email checks are Blocked.
  const a = admin();
  const { data, error } = await a.auth.admin.generateLink({ type: "magiclink", email });
  if(error) throw new Error(`fallback code failed: ${error.message}`);
  return data.properties.email_otp;
}

const watchBusy = page => page.evaluate(() => document.querySelectorAll("#groups .card, #groups .stub").length);

test("real user on the deployed site", async ({ page }) => {
  const problems = [];
  const ownHost = new URL(URL_).host;
  let supaHost = "";
  try{ supaHost = new URL(process.env.SUPABASE_URL || "").host; }catch(e){}
  const mine = u => { try{ const h = new URL(u).host; return h === ownHost || (supaHost && h === supaHost); }catch(e){ return false; } };
  page.on("console", m => { if(m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`console error: ${m.text().slice(0, 200)}`); });
  page.on("pageerror", e => problems.push(`page error: ${String(e).slice(0, 200)}`));
  page.on("requestfailed", r => { const t = (r.failure() || {}).errorText || ""; if(mine(r.url()) && !/ERR_ABORTED|cancelled/i.test(t)) problems.push(`request failed: ${r.method()} ${new URL(r.url()).pathname} ${t}`); });
  watchOtp(page);
  page.on("response", r => { if(mine(r.url()) && r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.request().method()} ${new URL(r.url()).pathname}`); });

  step("0 clean up any earlier test account");
  await cleanUp();
  try{
    // 1. wait for the deploy to serve this commit
    step(`1 wait for ${URL_} to serve commit ${EXPECTED_COMMIT || "(any)"}`);
    if(EXPECTED_COMMIT){
      const deadline = Date.now() + 15 * 60_000;
      let seen = "", seenBuild = 0;
      // CAS-1712: runs are serialised, so by the time this commit's run starts a NEWER push has often deployed over it
      // (site "ahead" of EXPECTED_COMMIT) and waiting for equality never succeeds. The build counter in version.json only
      // goes up, so a site at or past this checkout's own build contains this commit. Older builds still wait.
      let wantBuild = 0;
      try{ wantBuild = Number(JSON.parse(readFileSync("version.json", "utf8")).build) || 0; }catch(e){}
      const ok = () => seen && (EXPECTED_COMMIT.startsWith(seen) || seen.startsWith(EXPECTED_COMMIT) || (wantBuild > 0 && seenBuild >= wantBuild));
      while(Date.now() < deadline){
        try{
          // version.json is where deployed-smoke.yml takes EXPECTED_COMMIT from; build-info.js can carry a different stamp.
          const r = await fetch(`${URL_}version.json?t=${Date.now()}`, { cache: "no-store" });
          const txt = await r.text();
          const m = /commit["']?\s*:\s*["']([0-9a-f]{7,40})["']/.exec(txt);
          const b = /build["']?\s*:\s*(\d+)/.exec(txt);
          seen = m ? m[1] : "";
          seenBuild = b ? Number(b[1]) : 0;
          if(ok()) break;
        }catch(e){}
        await new Promise(res => setTimeout(res, 15_000));
      }
      expect(ok(), `DEPLOY: ${URL_} still serves commit "${seen || "unknown"}" after 15 minutes (build ${seenBuild}), expected ${EXPECTED_COMMIT} (build ${wantBuild})`).toBeTruthy();
    }

    // 2. environment
    await page.goto(URL_);
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    step("2 confirm the environment");
    const env = await page.evaluate(() => window.CASCADE_CONFIG && window.CASCADE_CONFIG.ENV);
    expect(env, `ENV: CASCADE_CONFIG.ENV is "${env}", expected "${ENV_}" - the site is pointed at the wrong environment`).toBe(ENV_);
    const dbUp = await page.evaluate(() => !!(window.CascadeAuth && window.CascadeAuth.enabled));
    expect(dbUp, "DATABASE: the site has no working database connection (CascadeAuth is not enabled)").toBe(true);

    // 3 + 4. first-run setup as a new person
    step("3 first-run questions and the first agent");
    await page.waitForFunction(() => document.querySelector("#oafScreen.open") || document.querySelector("#splashCta"));
    if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))){
      try{ await page.locator("#splashCta").click({ timeout: 5000 }); }
      catch(e){ if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))) throw e; }
    }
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
      await page.waitForTimeout(150);
    }
    await expect(page.locator("#membScreen.open")).toBeVisible();

    // sign-up: email, promo code, then the code from the real email
    step("3a sign up with email and promo code");
    await page.locator("#membEmail").fill(QA_EMAIL);
    await page.locator("#membPromoLink").click();
    await page.locator("#membPromoCode").fill(PROMO);
    const started = Date.now();
    await page.locator(".membcta").click();
    await codeBox(page, "#membCode", "SIGNUP: no code box appeared - the site could not send a sign-in code");
    await expect(page.locator("#membPromoErr"), "SIGNUP: the promo code was not accepted").toBeHidden();
    expect(await page.evaluate(() => window.CascadeAuth.status)).not.toBe("signed-in");

    let code;
    if(emailBlocked){
      console.log(`[smoke] BLOCKED: email checks skipped, missing secrets: ${missingMs.join(", ")}`);
      results.emailChecks = "Blocked";
      code = await fallbackCode();
    } else {
      step("3b read and check the real sign-in email");
      code = checkEmail(await readSignInEmail(started));
      results.emailChecks = "Pass";
    }
    await recordVerify(page);   // CAS-2050: so a stuck sign-up says what verify answered
    await page.locator("#membCode").fill(code);
    await page.locator(".membcta").click();
    await expectMembershipClosed(page, emailBlocked ? "admin fallback" : "real email");
    expect(await page.evaluate(() => window.CascadeAuth.status)).toBe("signed-in");

    // reach Watch with films showing
    step("4 reach Watch with films showing");
    await page.waitForFunction(() => document.querySelectorAll("#groups .card, #groups .stub").length > 0, null, { timeout: 60_000 });
    if(await page.locator("#tutScrim.open").count() === 0){
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    }
    if(await page.locator("#tutScrim.open").count() > 0){
      await page.locator("#tutSkipBtn").click();
      if(await page.locator("#tutScrim.open").count() > 0) await page.locator("#tutNextBtn").click();
      await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);
    }
    expect(await page.locator("#groups .card").count(), "WATCH: Watch shows no films after sign-up").toBeGreaterThan(0);
    const listsBefore = await page.evaluate(() => cascades.map(c => c.name).join("|"));
    expect(listsBefore.length, "LISTS: the new account has no list/agent").toBeGreaterThan(0);

    // 5. core features, through the interface only
    step("5 open a film, rate it, change an alert setting");
    const first = page.locator("#groups .card").first();
    await first.locator(".titletext").first().click();
    if(await page.locator("#filmPage.open").count() > 0){
      await page.locator("#filmPage .fpclose button").first().click();
      await expect(page.locator("#filmPage")).not.toHaveClass(/open/);
    }
    await expect(first.locator(".ctl.watch"), "FILM: the film card did not stay usable after opening it").toBeVisible();
    await first.locator(".ctl.watch").click();
    const options = page.locator(".cpop .cseg .cl");
    await expect(options.first()).toBeVisible();
    await options.first().click();
    await expect.poll(() => page.evaluate(() => watched.size), { timeout: 15_000 }).toBeGreaterThan(0);
    const watchedBefore = await page.evaluate(() => watched.size);

    await page.locator("#navMenuBtn").click();
    await page.locator("#navMenu .navitem", { hasText: "Settings" }).click();
    await page.locator("#settingsScreen .urow", { hasText: "Notification Settings" }).click();
    const inAppBefore = await page.evaluate(() => notifyPrefs.inApp);
    await page.locator("#notifyScreen .bigtoggle", { hasText: "Allow in-app notifications" }).click();
    await expect.poll(() => page.evaluate(() => notifyPrefs.inApp)).toBe(!inAppBefore);
    await page.waitForTimeout(3_000);   // let the change reach the database before signing out
    // Sign-out asks "Some changes haven't saved yet. Sign out anyway?" while the account queue still owes a write,
    // and Playwright dismisses that prompt, which cancels the sign-out. So wait until nothing is owed; if it never
    // empties the sign-out below still fails visibly, the same as it would for a real user.
    await expect.poll(() => page.evaluate(() => (window.CascadeAccountStore?.queue || []).length), { message: "PERSIST: changes were still unsent 180s after making them", timeout: 180_000, intervals: [2_000] }).toBe(0);
    await page.locator("#notifyScreen .osback").click();
    await page.locator("#settingsScreen .osback").click();

    // sign out, sign back in
    step("5b sign out, sign back in");
    await page.locator("#navMenuBtn").click();
    await page.locator("#navMenu .navitem", { hasText: "Account" }).click();
    await page.locator(".urow", { has: page.locator(".ut", { hasText: "Signed in" }) }).click();
    await expect(page.locator("#authModal")).toHaveClass(/open/);
    await page.locator("#authSignOut").click();
    await expect(page.locator("#splash")).toHaveClass(/open/);

    // Supabase allows one sign-in code per address per 60s; asking sooner returns HTTP 429 (the app handles it, but it
    // would also mean no fresh email). A real user who signs back in this fast is rate-limited too, so wait it out.
    // CAS-1918: measure from the last code request actually seen (not the click that started it, which can be well
    // before the request reaches Supabase) and keep 65s between requests for the same address.
    const lastReq = otpCalls.length ? otpCalls[otpCalls.length - 1].ms : started;
    const sinceLastCode = Date.now() - lastReq;
    if(sinceLastCode < 65_000) await page.waitForTimeout(65_000 - sinceLastCode);
    const signInStart = Date.now();
    await page.locator("#splashLogin").click();
    await page.locator("#authEmail").fill(QA_EMAIL);
    const callsBefore = otpCalls.length;
    await page.locator("#authContinue").click();
    await codeBox(page, "#authCode", "SIGNIN: no code box appeared when signing back in");
    // If Supabase still refused (429), wait the interval it states (default 65s) and ask once more. A second refusal
    // is left as the last request so the RATE-LIMITED cause is reported.
    await expect.poll(() => otpCalls.length, { timeout: 15_000 }).toBeGreaterThan(callsBefore).catch(() => {});
    const refused = otpCalls[otpCalls.length - 1];
    if(otpCalls.length > callsBefore && refused.status === 429){
      const m = /(\d+)\s*seconds?/i.exec(refused.msg || "");
      const waitMs = ((m ? Number(m[1]) : 60) + 5) * 1000;
      step(`5b code request refused (429); waiting ${waitMs / 1000}s then retrying once`);
      await page.waitForTimeout(waitMs);
      await page.locator("#authResend").click();
    }
    const code2 = emailBlocked ? await fallbackCode() : checkEmail(await readSignInEmail(signInStart));
    await page.locator("#authCode").fill(code2);
    await page.locator("#authVerifyBtn").click();
    await page.waitForFunction(() => window.CascadeAuth.status === "signed-in", null, { timeout: 60_000 });
    if(await page.locator("#authModal.open").count() > 0 && await page.locator("#authDone").count() > 0) await page.locator("#authDone").click().catch(() => {});
    await expect.poll(() => watchBusy(page), { timeout: 60_000 }).toBeGreaterThan(0);

    step("5c same lists, rating and setting after signing back in");
    // The account's lists arrive in their own fetch, after the film cards (watchBusy) are already drawn, so read
    // them only once they are present or the wait runs out; a list that never comes back still fails below.
    await expect.poll(() => page.evaluate(() => cascades.length), { timeout: 30_000 }).toBeGreaterThan(0).catch(() => {});
    const listsAfter = await page.evaluate(() => cascades.map(c => c.name).join("|"));
    expect(listsAfter, `PERSIST: lists differ after signing back in (before: "${listsBefore}", after: "${listsAfter}")`).toBe(listsBefore);
    await expect.poll(() => page.evaluate(() => watched.size), { message: "PERSIST: the rating did not survive sign-out/in", timeout: 30_000 }).toBe(watchedBefore);
    expect(await page.evaluate(() => notifyPrefs.inApp), "PERSIST: the alert setting did not survive sign-out/in").toBe(!inAppBefore);

    // 6. no console errors or failed requests to our own hosts
    step("6 no console errors or failed requests");
    expect(problems, `ERRORS on the deployed site:\n${problems.join("\n")}`).toEqual([]);
  } finally {
    // 7. clean up
    step("7 delete the test account");
    try{ await cleanUp(); }catch(e){ console.log(`[smoke] clean-up failed: ${e.message}`); results.cleanupError = e.message; }
    finish();
  }
});

// CAS-2081: the second sign-up path. A web guest confirms the sign-in code FIRST, lands on the invite-only screen, and only
// then applies the promo code. Until complete_membership() has returned 'created' no account row may be written for the new
// user (any notify_prefs/user_prefs row makes it answer 'account_exists' and drop the guest's whole onboarding draft, which
// restarted Account setup). The first test above covers the promo-before-code path and must keep passing unchanged.
const PROMO_AFTER_EMAIL = QA_EMAIL.replace("@", "-promoafter@");
test("promo code applied after the sign-in code keeps the onboarding answers", async ({ page }) => {
  watchOtp(page);
  allowanceGuard();   // CAS-2186: do not ask for another code once the provider has refused for the allowance
  step("P0 clean up any earlier promo-after-code account");
  await cleanUp(PROMO_AFTER_EMAIL);
  try{
    await page.goto(URL_);
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector("#oafScreen.open") || document.querySelector("#splashCta"));
    if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))){
      try{ await page.locator("#splashCta").click({ timeout: 5000 }); }
      catch(e){ if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))) throw e; }
    }
    step("P1 first-run questions");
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
      await page.waitForTimeout(150);
    }
    await expect(page.locator("#membScreen.open")).toBeVisible();
    // What the guest answered, as the app would save it. Compared with the database row below.
    const draft = await page.evaluate(() => { const r = window.CascadePersistence.userPrefsRow(); return { sub: r.sub_services || [], store: r.store_services || [], agents: cascades.length }; });
    expect(draft.agents, "DRAFT: the guest has no list before sign-up").toBeGreaterThan(0);

    step("P2 sign up with email only (no promo code on this screen)");
    await page.locator("#membEmail").fill(PROMO_AFTER_EMAIL);
    const started = Date.now();
    await page.locator(".membcta").click();
    await codeBox(page, "#membCode", "SIGNUP: no code box appeared - the site could not send a sign-in code");
    const code = emailBlocked ? await fallbackCode(PROMO_AFTER_EMAIL) : checkEmail(await readSignInEmail(started, PROMO_AFTER_EMAIL));
    await recordVerify(page);
    await page.locator("#membCode").fill(code);
    await page.locator(".membcta").click();

    step("P3 invite-only screen, then apply the promo code");
    await expect(page.locator("#membInviteMsg"), "INVITE: the invite-only screen did not appear after the code was confirmed").toBeVisible({ timeout: 60_000 });
    await page.locator("#membPromoLink").click();
    await page.locator("#membPromoCode").fill(PROMO);
    await page.locator("#membPromoApply").click();
    await expectMembershipClosed(page, "promo after code");
    await expect(page.locator("#oafScreen.open"), "SIGNUP: Account setup restarted after the promo code was applied").toHaveCount(0);
    await page.waitForFunction(() => document.querySelectorAll("#groups .card, #groups .stub").length > 0, null, { timeout: 60_000 });

    step("P4 the account holds the onboarding answers");
    const a = admin();
    const { data: users } = await a.auth.admin.listUsers({ page: 1, perPage: 200 });
    let uid = (users.users.find(u => (u.email || "").toLowerCase() === PROMO_AFTER_EMAIL.toLowerCase()) || {}).id;
    expect(uid, "ACCOUNT: the test user was not found").toBeTruthy();
    let prefs = null;
    await expect.poll(async () => {
      const r = await a.from("user_prefs").select("membership_completed_at, sub_services, store_services").eq("user_id", uid).maybeSingle();
      prefs = r.data; return !!(prefs && prefs.membership_completed_at);
    }, { message: "ACCOUNT: user_prefs.membership_completed_at was never set - complete_membership did not save the draft", timeout: 30_000 }).toBe(true);
    expect(prefs.sub_services || [], "ACCOUNT: sub_services differ from what the guest answered").toEqual(draft.sub);
    expect(prefs.store_services || [], "ACCOUNT: store_services differ from what the guest answered").toEqual(draft.store);
    const { data: agents } = await a.from("cascades").select("id").eq("user_id", uid);
    expect((agents || []).length, "ACCOUNT: the guest's list was not saved").toBeGreaterThan(0);

    step("P5 a reload opens Watch, not Account setup");
    await page.reload();
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.status === "signed-in", null, { timeout: 60_000 });
    await expect.poll(() => watchBusy(page), { timeout: 60_000 }).toBeGreaterThan(0);
    await expect(page.locator("#oafScreen.open"), "RELOAD: Account setup opened after reload").toHaveCount(0);
  } finally {
    step("P6 delete the promo-after-code test account");
    try{ await cleanUp(PROMO_AFTER_EMAIL); }catch(e){ console.log(`[smoke] clean-up failed: ${e.message}`); results.cleanupError = e.message; }
    finish();
  }
});

// CAS-2101: the third sign-up path. Another account signs out in this tab, then a new person signs up with a promo code in the SAME
// page. On staging (a9f8a41) the new account kept its membership but lost every onboarding answer: notify_prefs was written 75 ms
// before complete_membership(), which then answered 'account_exists' and dropped the draft. This case must fail on that build and
// pass once the write is held. On any failure it keeps what the next run needs to read: the app's own "[CAS-2101]" console trace, every
// request to the site and the database in order (notify_prefs and the membership calls included), and the Playwright trace.
const SIGNOUT_A = QA_EMAIL.replace("@", "-signoutA@");
const SIGNOUT_B = QA_EMAIL.replace("@", "-signoutB@");
test("sign-up after another account signed out in the same tab keeps the onboarding answers", async ({ page }, testInfo) => {
  watchOtp(page);
  allowanceGuard();
  const netLog = [], consoleLog = [];
  const t0 = Date.now();
  const stamp = () => String(Date.now() - t0).padStart(7, " ");
  page.on("console", m => { const t = m.text(); if(/\[CAS-2101\]|\[CAS-460\]/.test(t) || m.type() === "error" || m.type() === "warning") consoleLog.push(`${stamp()}ms ${m.type()} ${t.slice(0, 400)}`); });
  page.on("pageerror", e => consoleLog.push(`${stamp()}ms pageerror ${String(e).slice(0, 400)}`));
  page.on("request", r => { const u = new URL(r.url()); if(/supabase\.co$/.test(u.host) || u.host === new URL(URL_).host) if(u.pathname !== "/" && !/\.(js|css|png|jpg|webp|svg|json|woff2?)$/.test(u.pathname)) netLog.push(`${stamp()}ms -> ${r.method()} ${u.pathname}`); });
  page.on("response", r => { const u = new URL(r.url()); if(/supabase\.co$/.test(u.host)) netLog.push(`${stamp()}ms <- ${r.status()} ${r.request().method()} ${u.pathname}`); });
  // CAS-2101 (step 1d): run 49271961183 (at 64cea69) hung the full 20 minutes with the 30 s splash bound NOT firing, so the hang is in the
  // second firstRun() or later, in an action with no timeout (playwright's default is none). Bound every action and wait in this case and,
  // on any failure, record what is on screen, so the next run names the stuck step instead of a bare test timeout.
  page.setDefaultTimeout(30_000);
  const screenNow = async () => page.evaluate(() => {
    const open = [...document.querySelectorAll(".open")].map(el => el.id || el.className).slice(0, 30);
    const cta = document.getElementById("oafCta"); const r = cta ? cta.getBoundingClientRect() : null;
    const top = r && r.width ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    return { open, oafStep: typeof oafStep !== "undefined" ? oafStep : null, oafCtaRect: r && [r.left, r.top, r.width, r.height], oafCtaDisabled: cta && cta.disabled, topElement: top && (top.id || top.className || top.tagName), osh: (document.querySelector("#oafInner .osh") || {}).textContent || null, auth: window.CascadeAuth && window.CascadeAuth.status };
  }).catch(x => ({ evaluateFailed: String(x) }));
  const keepEvidence = async () => {
    consoleLog.push(`${stamp()}ms SCREEN at failure: ${JSON.stringify(await screenNow())}`);
    const body = JSON.stringify({ consoleLog, netLog }, null, 1);
    try{ writeFileSync("signout-signup-trace.json", body); }catch(e){}
    try{ await testInfo.attach("signout-signup-trace", { body, contentType: "application/json" }); }catch(e){}
  };

  const firstRun = async () => {
    await page.waitForFunction(() => document.querySelector("#oafScreen.open") || document.querySelector("#splashCta"));
    if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))){
      try{ await page.locator("#splashCta").click({ timeout: 5000 }); }
      catch(e){ if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))) throw e; }
    }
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
      await page.waitForTimeout(150);
    }
    await expect(page.locator("#membScreen.open")).toBeVisible();
  };
  // promo code and email together on the sign-up screen, then the emailed code (the same path as the first test above)
  const promoSignUp = async (email) => {
    await page.locator("#membEmail").fill(email);
    await page.locator("#membPromoLink").click();
    await page.locator("#membPromoCode").fill(PROMO);
    const started = Date.now();
    await page.locator(".membcta").click();
    await codeBox(page, "#membCode", "SIGNUP: no code box appeared - the site could not send a sign-in code");
    await expect(page.locator("#membPromoErr"), "SIGNUP: the promo code was not accepted").toBeHidden();
    const code = emailBlocked ? await fallbackCode(email) : checkEmail(await readSignInEmail(started, email));
    await recordVerify(page);
    await page.locator("#membCode").fill(code);
    await page.locator(".membcta").click();
    await expectMembershipClosed(page, emailBlocked ? "admin fallback" : "real email");
  };

  step("S0 clean up earlier sign-out test accounts");
  await cleanUp(SIGNOUT_A); await cleanUp(SIGNOUT_B);
  try{ await purgeTestRedemptions(); }catch(e){ console.log(`[smoke] purge failed: ${e.message}`); }
  try{
    await page.goto(URL_);
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    step("S1 first account signs up");
    await firstRun();
    await promoSignUp(SIGNOUT_A);
    await page.waitForFunction(() => document.querySelectorAll("#groups .card, #groups .stub").length > 0, null, { timeout: 60_000 });
    if(await page.locator("#tutScrim.open").count() > 0){
      await page.locator("#tutSkipBtn").click();
      if(await page.locator("#tutScrim.open").count() > 0) await page.locator("#tutNextBtn").click();
    }
    await expect.poll(() => page.evaluate(() => (window.CascadeAccountStore?.queue || []).length), { message: "PERSIST: changes were still unsent 180s after the first sign-up", timeout: 180_000, intervals: [2_000] }).toBe(0);   // CAS-2101: the first account's ~6,300-row agent_films flush took ~50 s on the real site (run 49244237493); this wait only gets the first account quiet before it signs out

    step("S2 first account signs out in this tab");
    await page.locator("#navMenuBtn").click();
    await page.locator("#navMenu .navitem", { hasText: "Account" }).click();
    await page.locator(".urow", { has: page.locator(".ut", { hasText: "Signed in" }) }).click();
    await expect(page.locator("#authModal")).toHaveClass(/open/);
    await page.locator("#authSignOut").click();
    await expect(page.locator("#splash")).toHaveClass(/open/);

    step("S3 second person signs up with a promo code in the same page");
    consoleLog.push(`${stamp()}ms ---- second sign-up starts`); netLog.push(`${stamp()}ms ---- second sign-up starts`);
    // CAS-2101 (step 1c): run 49263788106 sat here for the whole 20 minutes with no request and no console line, so this click (or the
    // first-run wait after it) never finished. Bound it, and on a hang write down what is on screen so the next run names the cause.
    try{
      await page.locator("#splashCta").click({ timeout: 30_000 });
      await page.waitForFunction(() => !!document.querySelector("#oafScreen.open"), null, { timeout: 30_000 });
    }catch(e){
      const screen = await page.evaluate(() => {
        const open = [...document.querySelectorAll(".open")].map(el => el.id || el.className).slice(0, 30);
        const cta = document.getElementById("splashCta"); const r = cta ? cta.getBoundingClientRect() : null;
        const top = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
        return { open, ctaRect: r && [r.left, r.top, r.width, r.height], ctaDisabled: cta && cta.disabled, topElement: top && (top.id || top.className || top.tagName), flowOaf: typeof oafStep !== "undefined" ? oafStep : null, bodyLocked: document.body.className };
      }).catch(x => ({ evaluateFailed: String(x) }));
      consoleLog.push(`${stamp()}ms SCREEN after sign-out, splash click: ${JSON.stringify(screen)} :: ${String(e).slice(0, 200)}`);
      await keepEvidence();
      throw new Error(`SIGNOUT: the splash 'Become a member' button could not start sign-up after a sign-out - ${JSON.stringify(screen)}`);
    }
    await firstRun();
    const draft = await page.evaluate(() => { const r = window.CascadePersistence.userPrefsRow(); return { sub: r.sub_services || [], store: r.store_services || [], agents: cascades.length }; });
    expect(draft.agents, "DRAFT: the guest has no list before sign-up").toBeGreaterThan(0);
    await promoSignUp(SIGNOUT_B);
    await expect(page.locator("#oafScreen.open"), "SIGNUP: Account setup restarted after the sign-in code was accepted").toHaveCount(0);
    expect(await page.locator("text=You already have a Cascade account").count(), "SIGNUP: a brand-new account was told it already has an account").toBe(0);
    await page.waitForFunction(() => document.querySelectorAll("#groups .card, #groups .stub").length > 0, null, { timeout: 60_000 });

    step("S4 the second account holds the onboarding answers in the database");
    const a = admin();
    const { data: users } = await a.auth.admin.listUsers({ page: 1, perPage: 200 });
    const uid = (users.users.find(u => (u.email || "").toLowerCase() === SIGNOUT_B.toLowerCase()) || {}).id;
    expect(uid, "ACCOUNT: the second test user was not found").toBeTruthy();
    let prefs = null;
    await expect.poll(async () => {
      const r = await a.from("user_prefs").select("membership_completed_at, sub_services, store_services").eq("user_id", uid).maybeSingle();
      prefs = r.data; return !!(prefs && prefs.membership_completed_at);
    }, { message: "ACCOUNT: user_prefs.membership_completed_at was never set - complete_membership did not save the draft", timeout: 30_000 }).toBe(true);
    expect(prefs.sub_services || [], "ACCOUNT: sub_services differ from what the guest answered").toEqual(draft.sub);
    expect(prefs.store_services || [], "ACCOUNT: store_services differ from what the guest answered").toEqual(draft.store);
    const { data: agents } = await a.from("cascades").select("id").eq("user_id", uid);
    expect((agents || []).length, "ACCOUNT: the guest's lists were not saved (cascades rows)").toBeGreaterThan(0);

    step("S5 a reload opens Watch, not Account setup or the promo screen");
    await page.reload();
    await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES), null, { timeout: 60_000 });
    await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.status === "signed-in", null, { timeout: 60_000 });
    await expect.poll(() => watchBusy(page), { timeout: 60_000 }).toBeGreaterThan(0);
    await expect(page.locator("#oafScreen.open"), "RELOAD: Account setup opened after reload").toHaveCount(0);
    await expect(page.locator("#membInviteMsg"), "RELOAD: a member was shown the invite-only promo screen").toHaveCount(0);
  } catch(e){
    await keepEvidence();
    throw e;
  } finally {
    step("S6 delete the sign-out test accounts");
    try{ await cleanUp(SIGNOUT_A); await cleanUp(SIGNOUT_B); await purgeTestRedemptions(); }catch(e){ console.log(`[smoke] clean-up failed: ${e.message}`); results.cleanupError = e.message; }
    finish();
  }
});
