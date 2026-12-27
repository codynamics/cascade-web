// CAS-232: shared driving for the e2e specs.
//
// The rule here is that anything a PERSON does, the test clicks — the splash CTA, the priority answer, an agent
// card, Continue. Only reading uses page.evaluate. A harness that drove the flow by calling flowPriority()
// pickStarter() directly would still pass with every button on the page unwired, which is most of what an
// end-to-end suite is for.
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

export const PRESET_NAMES = {
  // CAS-261: Nominees & Awards left the cinema lane — the cinema control set is Scale + Buzz, so there was
  // no awards criterion for it to stand on there.
  // CAS-307: Family Movies is the third cinema door, after Blockbusters and Date Night.
  cinema: ["Blockbusters", "Date Night", "Family Movies", "Totally Custom"],
  stream: ["Loved & Acclaimed", "Date Night", "Everyday Favourites", "Nominees & Awards", "Totally Custom"],
};

/** CAS-1563: the app reads public.memberships (CAS-971/CAS-1531) and holds a signed-in account with no active
 * membership on the membership screen. A spec's fake supabase-js that answers every table with `{data: []}` (or
 * has no `select` on it) therefore gates the app. Append this to a fake client script, AFTER it assigns
 * window.supabase: it wraps createClient so `from("memberships")` answers one active member row (any chained
 * select/eq/maybeSingle), leaving every other table/rpc to the
 * spec's own fake. */
export function withActiveMember(script){
  return script + `
;(function(){
  const sb = window.supabase;
  if(!sb || typeof sb.createClient !== "function" || sb.__casMemberWrapped) return;
  const orig = sb.createClient.bind(sb);
  const ROW = { status: "active", expires_at: "2099-12-31T00:00:00Z", is_trial: false, source: "e2e" };
  const memberChain = () => new Proxy(() => {}, {
    get: (_t, prop) => prop === "then" ? (resolve) => resolve({ data: ROW, error: null }) : () => memberChain(),
    apply: () => memberChain(),
  });
  sb.createClient = function(){
    const client = orig.apply(sb, arguments);
    const origFrom = client.from && client.from.bind(client);
    client.from = (table) => table === "memberships" ? memberChain() : origFrom(table);
    const origRpc = client.rpc && client.rpc.bind(client);
    client.rpc = (fn, args) => origRpc ? origRpc(fn, args) : Promise.resolve({ data: null, error: null });
    return client;
  };
  sb.__casMemberWrapped = true;
})();
`;
}

/** CAS-2259: an uncaught error or unhandled promise rejection inside the app fails the test it happened in.
 * Until now the signed-in specs only printed pageerrors, so "reading 'cascade_id'" sat on staging with every gate
 * green. Installed by gotoFresh (every helper boot path goes through it), once per page.
 *
 * Two kinds of ignored error, each with a reason:
 *  - NETWORK_NOISE: global patterns for errors that come only from requests the tests block or abort on purpose.
 *    Flaky by nature (they depend on timing), so there is no "must still happen" check on them.
 *  - KNOWN_APP_ERRORS: real app errors already raised as a Bug, listed per spec + test title with the ticket key.
 *    The test FAILS if a listed error no longer happens in the test it is listed for, so the entry gets removed
 *    when the bug is fixed instead of silently hiding the next one. */
export const NETWORK_NOISE = [
  // WebKit reports a fetch aborted by a navigation (gotoFresh does two page.goto) or refused because the test
  // blocks the host (config.js 404, TMDB/YouTube images) as an unhandled "Fetch API cannot load ... access
  // control checks" rejection. Network noise, not a throw from app code (CAS-885, CAS-2054).
  { match: /Fetch API cannot load/, reason: "fetch aborted by a navigation or blocked on purpose by the test" },
  // CAS-2275: the same WebKit rejection arrives without the "Fetch API cannot load" prefix when a request to the
  // local Supabase (e.g. the agent_films upsert) is still in flight as the test reloads the page.
  { match: /^\S+ due to access control checks\.?$/, reason: "in-flight request cut off by a reload (WebKit message, no prefix)" },
];
export const KNOWN_APP_ERRORS = [
  // { spec: "CAS-NNNN.spec.mjs", test: "part of the test title", match: /message/, bug: "CAS-NNNN", reason: "..." }
];

/** Pure core of the check, so it can be proven without a real failing test: feeds on pageerror values and
 * reports every one that is not ignored. `report(text)` is called per unexpected error; `staleKnown()` lists the
 * KNOWN_APP_ERRORS entries for this spec/test that never happened. */
export function createAppErrorCheck({ spec, title, report, seen = new Set(), noise = NETWORK_NOISE, known = KNOWN_APP_ERRORS }){
  const mine = known.filter(k => k.spec === spec && title.includes(k.test));
  return {
    onError(err){
      const message = String((err && err.message) || err);
      if(noise.some(n => n.match.test(message))) return;
      const hit = mine.find(k => k.match.test(message));
      if(hit){ seen.add(hit); return; }
      const stack = String((err && err.stack) || "").split("\n").map(s => s.trim()).filter(Boolean)
        .filter(s => s !== message && !s.startsWith(message))[0] || "(no stack)";
      report(`app threw an uncaught error: ${message}\n  first stack line: ${stack}`);
    },
    staleKnown(){ return mine.filter(k => !seen.has(k)); },
  };
}

const watchedPages = new WeakSet();
const openWatched = new WeakMap(); // testInfo -> { open: number, check: [] }

function watchAppErrors(page){
  if(watchedPages.has(page)) return;
  watchedPages.add(page);
  let info;
  try{ info = test.info(); }catch(e){ return; } // not inside a test: nothing to fail
  const spec = info.file.split(/[\\/]/).pop();
  let group = openWatched.get(info);
  if(!group){ group = { open: 0, seen: new Set() }; openWatched.set(info, group); }
  group.open += 1;
  const check = createAppErrorCheck({
    spec, title: info.title, seen: group.seen,
    report: text => { try{ expect.soft(text, "CAS-2259 uncaught app error").toBe("no uncaught error"); }catch(e){} },
  });
  page.on("pageerror", e => check.onError(e));
  page.on("close", () => {
    group.open -= 1;
    if(group.open > 0) return;
    // the last page of the test has closed: every listed known error must have happened on some page of it
    for(const k of check.staleKnown()){
      try{ expect.soft(k.bug, `CAS-2259 ${k.spec}: known error ${k.bug} (${k.match}) no longer happens - remove it from KNOWN_APP_ERRORS`).toBe("still happening"); }catch(e){}
    }
  });
}

/** The raw navigation freshApp does, with no opinion on config.js — cas317.spec.mjs needs this bare, since
 * it registers its own config.js/esm.sh routes and a route added later always wins over one added earlier. */
export async function gotoFresh(page){
  watchAppErrors(page);
  await page.goto("/index.html");
  // CAS-1798: empty the first page's in-memory usage log as well as storage. A signed-in first page auto-starts the
  // one-agent flow (afterSignIn) and logs onbstep_shown "oaf_welcome"; on navigating away its pagehide rewrites that
  // in-memory log to cascade_log AFTER the clear, so the real page's log began with a stale welcome and the
  // once-per-entry check saw it twice. Same cure as CAS-1611's freshLoad in analytics.spec.mjs, in the shared helper.
  await page.evaluate(() => { try{ usageLog = []; }catch(e){} try{ localStorage.clear(); }catch(e){} });
  await page.goto("/index.html");
  // MOVIES and friends are top-level `const` in a classic script, so they live in the global LEXICAL scope
  // are NOT properties of window — `window.MOVIES` is undefined while a bare `MOVIES` resolves fine. Worth
  // knowing before writing any page.evaluate against this app; it cost a run to learn.
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  return page;
}

/** A first-run app with nothing remembered — the splash, every time. */
export async function freshApp(page){
  // CAS-317: config.js is now a real, committed file carrying production Supabase credentials (that's
  // the ticket's whole point) — but the suite must stay guest-mode and network-free, exactly as it was
  // when config.js didn't exist, or every test would start hitting the live project. Only cas317.spec.mjs
  // opts back in, with a fake config + fake Supabase client of its own (via gotoFresh, above).
  await page.route("**/config.js", route => route.fulfill({ status: 404, body: "" }));
  return gotoFresh(page);
}

/** CAS-1110: CASCADE_E2E_SUPABASE_URL/ANON_KEY/SERVICE_ROLE_KEY are set by scripts/test-e2e.mjs, which
 * starts a local Supabase stack — never the live project, which this never touches. Read lazily (not at
 * import time) so specs that don't call freshAppSignedIn()/toShortlist() can still import this module
 * without the wrapper script running. */
function signedInEnv(){
  const url = process.env.CASCADE_E2E_SUPABASE_URL;
  const anonKey = process.env.CASCADE_E2E_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.CASCADE_E2E_SUPABASE_SERVICE_ROLE_KEY;
  if(!url || !anonKey || !serviceRoleKey){
    throw new Error('freshAppSignedIn()/toShortlist() need CASCADE_E2E_SUPABASE_URL, CASCADE_E2E_SUPABASE_ANON_KEY and CASCADE_E2E_SUPABASE_SERVICE_ROLE_KEY — run this suite via "npm run test:e2e", not Playwright directly');
  }
  return { url, anonKey, serviceRoleKey };
}

/** CAS-1136 decision 2: per-page network/console diagnostics for the signed-in specs, so a test that
 * times out can still show what was actually happening instead of just that it stalled. Populated by
 * freshAppSignedIn below; read by dumpSignedInDiagnostics, which the spec's own test.afterEach calls. */
const netDiagnostics = new WeakMap();

/** Strips everything but the path — no query string (so no tokens/keys riding along in it either). */
function urlPath(u){
  try{ return new URL(u).pathname; }catch(e){ return u; }
}

/** CAS-1136 decision 2: on a failed or timed-out test, print every request still in flight (method,
 * path, elapsed so far) and the last 30 buffered [page] console lines for whichever page called
 * freshAppSignedIn. A no-op for guest-mode tests (no diagnostics were ever recorded for their page)
 * for passing tests (nothing useful to add). */
export function dumpSignedInDiagnostics(page, testInfo){
  const diag = netDiagnostics.get(page);
  if(!diag || testInfo.status === testInfo.expectedStatus) return;
  if(diag.inFlight.size > 0){
    console.log(`[net] ${diag.inFlight.size} request(s) still in flight at failure:`);
    for(const { method, path, start } of diag.inFlight.values()){
      console.log(`[net]   ${method} ${path} (${Date.now() - start}ms so far)`);
    }
  }
  if(diag.consoleLines.length > 0){
    console.log(`[page] last ${diag.consoleLines.length} console line(s):`);
    for(const line of diag.consoleLines) console.log(line);
  }
}

let e2eUserSeq = 0;
/** A fresh, never-reused test email per call to freshAppSignedIn — see the function's own comment for why
 * a shared account across the whole run isn't safe here. */
function e2eTestEmail(){
  e2eUserSeq += 1;
  return `cas1110-e2e-${Date.now()}-${e2eUserSeq}@e2e.test`;
}

/** CAS-1110: the signed-in equivalent of freshApp — routes config.js at the local Supabase stack
 * injects a brand-new test user's real session into localStorage before the app's first script runs, so
 * CascadeAuth resolves signed-in on boot instead of guest. The storage key matches supabase-js's own
 * default derivation from the project URL (see supabase-js.js / app_template.html's own createClient
 * call: `sb-${new URL(url).hostname.split(".")[0]}-auth-token`) — a real confirmed session against the
 * real local stack, not a fake client. gotoFresh's own clear-storage-then-reload is unaffected: addInitScript
 * re-runs on every navigation in this page, so the session is back in place by the second `goto`.
 *
 * A fresh user per call, not one user shared by the whole suite (tests/e2e-integrity/helpers.mjs's
 * createTestUser/testEmail pattern, mirrored here): server-side account data (agents, cascades, ...) now
 * lives on the account, not localStorage, so a shared account would carry every earlier test's onboarding
 * into the next one — gotoFresh's localStorage.clear() only wipes the client cache, not the server rows a
 * signed-in boot immediately reloads. A fresh account per call keeps each test exactly as isolated as the
 * guest-mode suite always was. */
export async function freshAppSignedIn(page){
  // CAS-1136: temporary diagnostics — CI forwards nothing from inside the page by default, so when the
  // signed-in smoke gate hangs to its own 90s test timeout, the [CAS-460] perf-timing lines already around
  // recomputeFound/flushAgentFilmPushes (and any console.warn/error or uncaught page error) never reach the
  // run's log at all. Forwarding them here, once per signed-in boot, is what actually lets a future red run
  // show WHERE it stalled instead of just THAT it stalled.
  const diag = { inFlight: new Map(), consoleLines: [] };
  netDiagnostics.set(page, diag);
  const bufferLine = line => {
    diag.consoleLines.push(line);
    if(diag.consoleLines.length > 30) diag.consoleLines.shift();
  };
  page.on("console", msg => {
    const text = msg.text();
    const line = `[page] ${text}`;
    if(text.includes("[CAS-460]") || msg.type() === "error" || msg.type() === "warning") console.log(line);
    bufferLine(line);
  });
  page.on("pageerror", e => {
    const line = `[page error] ${String(e)}`;
    console.log(line);
    bufferLine(line);
  });
  // CAS-1136 decision 2: network logging for the signed-in specs, added to find where
  // "onboarding commits a real, de-duplicated agent roster" actually stalls — CI forwards no network
  // activity from inside the page by default, same blind spot the console/pageerror forwarding above
  // was added to close.
  page.on("request", req => {
    const path = urlPath(req.url());
    diag.inFlight.set(req, { method: req.method(), path, start: Date.now() });
    console.log(`[net] -> ${req.method()} ${path}`);
  });
  page.on("requestfinished", async req => {
    const info = diag.inFlight.get(req);
    diag.inFlight.delete(req);
    const duration = info ? Date.now() - info.start : null;
    let status = null;
    try{ const res = await req.response(); status = res ? res.status() : null; }catch(e){}
    console.log(`[net] <- ${req.method()} ${urlPath(req.url())} ${status} ${duration}ms`);
  });
  page.on("requestfailed", req => {
    const info = diag.inFlight.get(req);
    diag.inFlight.delete(req);
    const duration = info ? Date.now() - info.start : null;
    const errorText = (req.failure() && req.failure().errorText) || "unknown error";
    console.log(`[net] x  ${req.method()} ${urlPath(req.url())} FAILED ${errorText} ${duration}ms`);
  });
  const { url, anonKey, serviceRoleKey } = signedInEnv();
  const admin = createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = e2eTestEmail();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if(createErr) throw new Error(`createUser(${email}) failed: ${createErr.message}`);
  // CAS-971: the app holds a signed-in account with no active membership on the membership screen (which has
  // no purchase button on web). QA accounts are comped server-side, the documented mechanism.
  const { error: compErr } = await admin.from("memberships").upsert(
    { user_id: created.user.id, product_id: "comp", status: "active", expires_at: "2099-12-31", source: "comp" },
    { onConflict: "user_id" });
  if(compErr) throw new Error(`comp membership(${email}) failed: ${compErr.message}`);
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if(linkErr) throw new Error(`generateLink(${email}) failed: ${linkErr.message}`);
  const code = linkData && linkData.properties && linkData.properties.email_otp;
  if(!code) throw new Error(`generateLink(${email}) returned no email_otp`);
  const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: verifyData, error: verifyErr } = await anon.auth.verifyOtp({ email, token: code, type: "email" });
  if(verifyErr) throw new Error(`verifyOtp(${email}) failed: ${verifyErr.message}`);

  const storageKey = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  await page.route("**/config.js", route => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: ${JSON.stringify(url)}, SUPABASE_ANON_KEY: ${JSON.stringify(anonKey)} };`,
  }));
  await page.addInitScript(([key, value]) => {
    try{ localStorage.setItem(key, value); }catch(e){}
  }, [storageKey, JSON.stringify(verifyData.session)]);
  return gotoFresh(page);
}

/** Read the integer out of a "28 movies match right now" / "Continue · 28 films" style string. */
export const numberIn = s => {
  const m = String(s == null ? "" : s).replace(/,/g, "").match(/-?\d+/);
  return m ? Number(m[0]) : null;
};

/** CAS-911: click through the splash and the v2 sequence's own opening questions (cinema, rent),
 * then straight through every free-standing screen in between (the two agent reveals, styles, budget,
 * ages), answering "No" to partner and kids so v2_date/v2_family skip themselves — landing on
 * "v2_services", the same relative point in the flow "services" (S4) used to be the old sequence's
 * first counted step. Kept the name from the old flow's shortlist-of-agents screen this replaces;
 * `kind` only nudges the cinema question now, since every roster this builds is a MIX of agents —
 * there is no lane left to choose.
 * CAS-1110: boots signed in (freshAppSignedIn), not guest — the fresh test account it creates starts with
 * no agents, so the wizard runs exactly as it did signed out; only membScreen's email gate (toListing,
 * below) differs, and it already no-ops when the device is already signed in. Specs testing the
 * splash/onboarding entry itself, or sign-in/out mechanics directly, boot signed out on purpose and don't
 * call this.
 * CAS-1136: afterSignIn()'s own "never really onboarded" branch (CAS-1082) auto-starts the flow the moment
 * the account fan-out resolves a freshly-signed-in, cascade-less account — exactly the account this helper
 * boots with — racing the splash's documented boot -> auto-redirect flash (CAS-409) against this click. A
 * qa run's own network/console log (CAS-1136 decision 2) showed the redirect (flow_start/onbstep_shown)
 * landing well under a second after boot, before this click ever ran, which is what hung this helper for a
 * full 90s: #splashCta was already gone, so the click waited for an element that would never reappear. Not
 * a CAS-1136 app regression — this race exists independent of that ticket's own diff — so wait for whichever
 * actually happens instead of assuming the splash wins. */
export async function toShortlist(page, kind){
  await freshAppSignedIn(page);
  // CAS-1344: the first run is the one-agent flow (#oafScreen), not the old flowOn wizard.
  const oafUp = () => page.evaluate(() => !!document.querySelector("#oafScreen.open"));
  await page.waitForFunction(() => document.querySelector("#oafScreen.open") || document.querySelector("#splashCta"));
  if(!(await oafUp())){
    try{ await page.locator("#splashCta").click({ timeout: 5000 }); }
    catch(e){ if(!(await oafUp())) throw e; }
  }
  await walkToServices(page, kind);
}

/** The v2_about -> v2_services walk alone, split out of toShortlist() so a caller that boots its own
 * (signed-out, real-config) fresh app — the account-integrity suite's S1/S6/S10, which need a genuine guest
 * device to drive a real email signup rather than toShortlist()'s own freshAppSignedIn() boot — can still
 * answer the flow's two gated opening questions (cinema, rent) instead of finishFlow()'s blind Continue loop
 * hanging on them for 90s (CAS-1099 requeue: that is exactly what S1/S6/S10 did before this split existed). */
export async function walkToServices(page, kind){
  // CAS-1691: welcome, who (age + partner answered; Under 18 / No keeps the walk short), services.
  // `kind` is kept for callers' signatures; where-you-watch is no longer asked (all three windows are on).
  const cta = page.locator("#oafCta");
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");   // welcome
  await cta.click();
  await answerWho(page);
  await cta.click();
  await expect(page.locator("#oafSvcStores")).toBeVisible();             // services
}

/** CAS-1699: answer the "Who watches movies with you?" step - the age pill, then tap the partner / kids tiles if wanted
 * (both start unlit; the Young kids tile is disabled for Under 18). */
export async function answerWho(page, { age = "18plus", partner = "no", children = "no" } = {}){
  await expect(page.locator("#oafInner .osh")).toHaveText("Who watches movies with you?");
  await page.locator(`.agetile[data-val="${age}"]`).click();
  if(partner === "yes") await page.locator('.whotile[data-who="partner"]').click();
  if(children === "yes" && age === "18plus") await page.locator('.whotile[data-who="children"]').click();
}

/** Every card on the shortlist, as {name, countText, count}. */
export async function shortlistCards(page){
  return page.locator(".scard").evaluateAll(cards => cards.map(c => ({
    name: (c.querySelector(".sc-name")?.textContent || "").replace(/RECOMMENDED/, "").trim(),
    countText: (c.querySelector(".sc-match")?.textContent || "").trim(),
  })));
}

/** Tap the shortlist card whose title starts with `name`, landing on Mission. */
export async function pickCard(page, name){
  const card = page.locator(".scard", { has: page.locator(".sc-name", { hasText: name }) }).first();
  await card.click();
  await expect(page.locator(".osh", { hasText: "Mission" })).toBeVisible();
}

/** The step's own live count, read from the mirror above the controls. */
export const topCount = page => page.locator(".oscount").first().textContent().then(numberIn);

/** Whichever Continue is on screen — the flow's fixed bar, or a preview's own footer button. */
export function ctaLocator(page){
  return page.locator("#flowCta:visible, #onbStepCta:visible").first();
}
export const ctaCount = page => ctaLocator(page).textContent().then(numberIn);

/** Press Continue until the flow ends, landing on the membership page. CAS-911: this now walks
 * v2_services → v2_done (the roster commits here) → membership — generic enough that no step name
 * needs to be known here. Returns the done screen's "movies already found" count (oafDoneFound),
 * a roster-wide figure read off onbFlow.workingAgents, whichever generator committed it. */
export async function finishFlow(page){
  // CAS-1344: from the services step (or wherever the caller left the one-agent flow) to membership:
  // CAS-1699: services -> favourites (one genre on) -> people -> done -> Start watching (who is answered by walkToServices).
  const cta = page.locator("#oafCta");
  const step = () => page.evaluate(() => oafStep);
  for(let i = 0; i < 20; i++){
    const st = await step().catch(() => null);
    if(!(await page.evaluate(() => !!document.querySelector("#oafScreen.open")))) break;
    if(st === "favourites" && await page.evaluate(() => oafFavCount() === 0)){
      await page.locator("#oafFavGrid .favcell .favtoggle").first().click();
    } else if(st === "topSvc"){
      // Lee, 14 Nov: "which streaming service do you use most?" — pick the first.
      await expect(page.locator("#oafScreen:not([data-busy])")).toBeVisible();   // CAS-1704: settled before tapping
      await page.locator("#oafTopSvcOpts .chip").first().click();
    } else if(st === "who"){
      await answerWho(page);
    }
    await cta.click();
    await page.waitForTimeout(120);
    await page.waitForFunction(() => { const s = document.getElementById("oafScreen"); return !s || !s.hasAttribute("data-busy"); });
  }
  await expect(page.locator("#membScreen.open")).toBeVisible();
  // Lee, 14 Nov: the membership screen no longer prints a film count — return the done screen's own count.
  return await page.evaluate(() => oafDoneFound);
}

/** Close the membership page and land on the new agent's listing, fully streamed in.
 * CAS-976: finishing onboarding is also the tutorial's one automatic trigger point (a fresh account,
 * onboarded, with an agent, having never seen it — exactly what every caller here just built) — so by
 * default this also clears it, Skip-tour, the same way a person impatient to see their own listing would.
 * Every caller except CAS-976's own spec wants the plain, uninterrupted listing; pass
 * { skipTutorial: false } to see the tour as it actually first appears (starts it, as a banner tap would);
 * { skipTutorial: "leave" } to touch nothing and observe what the app does by itself (CAS-1735).
 * CAS-1030: membStart() (app_template.html) only proceeds straight to the listing for a guest (or an
 * already signed-in) device — membNeedsEmail() is also true for a device with a REAL (fake or not)
 * Supabase config that hasn't signed in yet, in which case membScreen renders an #membEmail field
 * membStart() silently no-ops without it (an unfilled/invalid email just sets membEmailError
 * returns), leaving #membScreen.open forever and hanging every caller's own toBeHidden() wait. Every
 * other spec here runs guest-mode (freshApp's config.js 404 keeps CascadeAuth.enabled false, so
 * #membEmail never renders) — only cas913's own configured-but-signed-out scenario hits this, so
 * filling it here when present costs the other callers nothing. */
export async function toListing(page, opts = {}){
  const { skipTutorial = true, settleTimeout = 30_000 } = opts;
  const membEmail = page.locator("#membEmail");
  const needsEmail = await membEmail.count() > 0;
  if(needsEmail) await membEmail.fill("e2e-smoke@example.com");
  await page.locator(".membcta").click();
  // CAS-1169: membStart() now only requests a one-time code (continueWithEmail) — it no longer signs in
  // by itself. The code is confirmed right here on #membScreen (State B), never on #authModal; a fake
  // client's verifyOtp in these specs accepts any code, so the exact value here doesn't matter.
  if(needsEmail){
    await expect(page.locator("#membCode")).toBeVisible({ timeout: 30_000 });
    // CAS-1056 AC2 (carried over): the email alone (just submitted via .membcta above) must not have
    // created a session — only a confirmed code does that.
    expect(await page.evaluate(() => window.CascadeAuth.status)).not.toBe("signed-in");
    await page.locator("#membCode").fill("123456");
    await page.locator(".membcta").click();
    expect(await page.evaluate(() => window.CascadeAuth.status)).toBe("signed-in");
  }
  await expect(page.locator("#membScreen.open")).toBeHidden({ timeout: settleTimeout });
  await settleListing(page, settleTimeout);
  if(skipTutorial === false){
    // CAS-1702: the tour no longer opens by itself after sign-up; callers that want to see it start it as a banner would.
    await page.evaluate(() => startTutorialV2());
  }
  if(skipTutorial === true){
    const tour = page.locator("#tutScrim.open");
    // maybeStartTutorial() (already called synchronously above, inside membStartWork) schedules the
    // actual open via requestAnimationFrame(()=>requestAnimationFrame(startTutorial)) — a fixed
    // millisecond wait here is a guess at how long two real frames take and can race a slow/loaded
    // headless webkit. Registering our own double rAF now lands after the app's, since callbacks
    // queued earlier in the same frame always run first, so this reliably observes the tour's own
    // open (or its absence) rather than guessing at a timeout.
    if(await tour.count() === 0){
      await page.evaluate(() => new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }));
    }
    if(await tour.count() > 0){
      await page.locator("#tutSkipBtn").click();
      // Lee, 14 Nov: skipping the Watch tutorial shows its closing box first; Done there ends it.
      if(await page.locator("#tutScrim.open").count() > 0) await page.locator("#tutNextBtn").click();
      await expect(page.locator("#tutScrim")).not.toHaveClass(/open/);
    }
  }
}

/** The listing streams its cards in batches, so wait for the count to stop moving. */
export async function settleListing(page, timeout = 30_000){
  await page.waitForFunction(() => {
    const g = document.querySelectorAll("#groups .group").length;
    return g > 0 || document.querySelector("#groups .emptyres, #groups .empty");
  }, null, { timeout: 30_000 });
  let last = -1;
  for(let i = 0; i < 60; i++){
    const n = await page.locator("#groups .card, #groups .stub").count();
    if(n === last) return n;
    last = n;
    await page.waitForTimeout(250);
  }
  return last;
}

/** CAS-1084: shared boot for specs that fake a sign-in to an account which already holds an agent, so the
 * fixture (invites/friends/whatever) loads via the app's own real 'cascade-auth-change' event instead of a
 * hand-set CascadeAuth object (which never fires it). This is the exact route CAS-740's own AC4 test
 * (smoke.spec.mjs) proves works: splashGo() always calls flowStart() with no idea yet whether the device is
 * signed in, so a fake getSession() that doesn't resolve until the test calls it explicitly reproduces that
 * ordering deterministically — landing on v2_about ("Let's find your movies.", #onbStepInner
 * .obhd) first, then afterSignIn() exits the wizard once the (fake, resolved) session says the account
 * already has agents. Replaces three specs' former local bootSignedIn copies, each of which instead waited
 * on `#obWho` — a v1 "who's watching" onboarding screen the v2 rework deleted outright (zero hits left in
 * app_template.html), which is why they'd hang until timeout.
 *
 * `resolveFnName` is the window-global each spec's own fake supabase-js script parks its getSession
 * resolver on (e.g. "__cas886ResolveSession") — a real `window.X = ...` assignment, so plain property
 * lookup reaches it. `readyFlagExpr`, given when a caller also needs to wait on the fixture actually
 * landing, is a page-context boolean expression string (e.g. "typeof invitesReady !== 'undefined' &&
 * invitesReady === true") rather than a bare flag name: like MOVIES (see gotoFresh above), invitesReady/
 * friendsReady are top-level `let`s in app_template.html's classic script, not window properties, so
 * `window[name]` can't reach them — only a real expression evaluated in page scope can. */
export async function bootAlreadySignedIn(page, { supabaseScript, resolveFnName, readyFlagExpr }){
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: "https://fake-project.supabase.test", SUPABASE_ANON_KEY: "fake-anon-key-not-a-real-secret" };`,
  }));
  await page.route("**/supabase-js.js", route => route.fulfill({
    contentType: "application/javascript",
    body: withActiveMember(supabaseScript),
  }));
  await gotoFresh(page);
  await page.waitForFunction(() => window.CascadeAuth && window.CascadeAuth.client);
  await page.locator("#splashCta").click();
  // splashGo() always starts the wizard (flowStart()) before the (deferred, async) auth module has had any
  // chance to answer whether this device is signed in — mirrors CAS-740 AC4's own first assertion after
  // this same click (smoke.spec.mjs).
  await expect(page.locator("#oafInner .osh")).toContainText("Let's find your movies.");   // CAS-1344: one-agent welcome
  await page.evaluate(name => window[name](), resolveFnName);
  // CAS-1159 requeue: 5000ms here (and below) was tight enough that e2e-full's heavier parallel-shard load
  // occasionally lost the race even though the mechanism itself is correct (CAS-886.spec.mjs:88 saw this) —
  // every sibling wait in this file for an account-sync/signed-in condition already uses 30_000ms.
  await page.waitForFunction(() => window.CascadeAuth.status === "signed-in", null, { timeout: 30_000 });
  await expect(page.locator("#onbStep")).not.toHaveClass(/open/);
  await expect(page.locator("#oafScreen")).not.toHaveClass(/open/);
  if(readyFlagExpr) await page.waitForFunction(readyFlagExpr, null, { timeout: 30_000 });
}

/** CAS-1246: Agents is a header chip again — reach it via a single tap on #agentsBtn, matching how a
 * person actually gets there now. */
export async function openAgentsScreenFromNav(page){
  await page.locator("#agentsBtn").click();
}
/** CAS-1126: "Where & when you'll watch" left the top menu for the new Settings screen — reach it via
 * Menu -> Settings -> the row, matching how a person actually gets there now. */
export async function openWhereWhenScreen(page){
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Settings" }).click();
  await page.locator("#settingsScreen .urow", { hasText: "Status tracking" }).click();
}
/** Back out of Where & when — which (CAS-1126) now resumes Settings rather than just closing, since
 * that's where this test opened it from — then back out of Settings too, landing on the listing
 * underneath both, the same two taps a person would make. */
export async function closeWhereWhenScreen(page){
  await page.locator("#wwScreen .osback").click();
  await expect(page.locator("#wwScreen")).not.toHaveClass(/open/);
  await page.locator("#settingsScreen .osback").click();
  await expect(page.locator("#settingsScreen")).not.toHaveClass(/open/);
}
/** Lee, 2026-11-09: "My streaming services" is back in the top menu (out of Settings). */
export async function openMyServicesScreen(page){
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "My streaming services" }).click();
}
/** Back out of My streaming services (its onbStep frame) — opened from the menu, so nothing to resume. */
export async function closeMyServicesScreen(page){
  await page.locator("#onbStep .osback").click();
  await expect(page.locator("#onbStep")).not.toHaveClass(/open/);
  await expect(page.locator("#settingsScreen")).not.toHaveClass(/open/);
}
/** CAS-1176: "How you're told" left the onboarding step frame for its own plain back-arrow-and-title
 * Settings screen — reach it via Menu -> Settings -> the row, same as Service tracking/My services. */
export async function openNotifyScreen(page){
  await page.locator("#navMenuBtn").click();
  await page.locator("#navMenu .navitem", { hasText: "Settings" }).click();
  await page.locator("#settingsScreen .urow", { hasText: "Notification Settings" }).click();
}
/** Back out of How you're told then out of the Settings screen it resumes to (CAS-1126's screenResume). */
export async function closeNotifyScreen(page){
  await page.locator("#notifyScreen .osback").click();
  await expect(page.locator("#notifyScreen")).not.toHaveClass(/open/);
  await page.locator("#settingsScreen .osback").click();
  await expect(page.locator("#settingsScreen")).not.toHaveClass(/open/);
}

/** CAS-1551: a fresh, fully onboarded GUEST device with one real one-agent account (no Supabase stack needed) —
 * the same recipe CAS-1206's onboardedGuestDevice uses: splash (or the auto-started flow) -> services ->
 * finishFlow -> listing. Pass { skipTutorial: false } to leave the Watch tutorial running as it first appears. */
export async function guestOnboarded(page, opts = {}){
  await freshApp(page);
  await page.waitForFunction(() => flowOn === true || document.querySelector("#splashCta"));
  if(!(await page.evaluate(() => flowOn === true))) await page.locator("#splashCta").click();
  await walkToServices(page, "cinema");
  await finishFlow(page);
  await toListing(page, opts);
  return page;
}

/** The listing's section headers, as {window, count}. */
export function sectionCounts(page){
  return page.locator("#groups .group").evaluateAll(gs => gs.map(g => ({
    window: g.dataset.g,
    count: Number((g.querySelector(".gcount")?.textContent || "0").trim()),
  })));
}
