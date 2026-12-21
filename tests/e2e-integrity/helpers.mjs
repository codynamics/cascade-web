// CAS-1093: shared driving for tests/e2e-integrity/*.spec.mjs — this suite runs against a REAL local
// Supabase stack (scripts/test-integrity.mjs starts it), never the live project. Every helper here that
// touches the database goes through the service_role client (`admin`, below), bypassing RLS the same way
// tests/rls/matrix.mjs's anon-role probing does from the other side — test setup and assertion, never
// shipped to the browser.
import { expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.CASCADE_INTEGRITY_SUPABASE_URL;
const ANON_KEY = process.env.CASCADE_INTEGRITY_SUPABASE_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.CASCADE_INTEGRITY_SUPABASE_SERVICE_ROLE_KEY;

for(const [name, value] of Object.entries({
  CASCADE_INTEGRITY_SUPABASE_URL: SUPABASE_URL,
  CASCADE_INTEGRITY_SUPABASE_ANON_KEY: ANON_KEY,
  CASCADE_INTEGRITY_SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
})){
  if(!value) throw new Error(`${name} is not set — run this suite via "npm run test:integrity", not Playwright directly`);
}

/** service_role client — test setup/assertions only, bypasses RLS. Never routed into the page. */
export const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let seq = 0;
/** A fresh, never-reused test email per call, namespaced to this run. */
export function testEmail(tag){
  seq += 1;
  return `cas1093-${tag}-${Date.now()}-${seq}@integrity.test`;
}

/** CAS-1224: a fresh, never-reused ref_code per call — same reasoning as testEmail(), so a retry (which
 * re-runs the whole test, seeding a new account) can never collide with a prior attempt's leftover row on
 * the partial-unique user_prefs_ref_code_idx. */
export function testRefCode(tag){
  seq += 1;
  return `${tag}-${Date.now()}-${seq}`;
}

/** A confirmed test user, created directly via the local admin API — no email round trip needed. */
export async function createTestUser(email){
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if(error) throw new Error(`createTestUser(${email}) failed: ${error.message}`);
  // CAS-971: comp the account so the membership gate lets it in (a QA account needs no purchase).
  const { error: compErr } = await admin.from("memberships").upsert(
    { user_id: data.user.id, product_id: "comp", status: "active", expires_at: "2099-12-31", source: "comp" },
    { onConflict: "user_id" });
  if(compErr) throw new Error(`comp membership(${email}) failed: ${compErr.message}`);
  return data.user;
}

/** CAS-1423: since the CAS-1344 one-agent cutover, signing in to an account with no v2 agent opens the
 * un-skippable migration wizard. The first seeded row therefore carries a minimal v2 agent's criteria (the
 * same shape oneAgentCommit builds), so sign-in lands on the listing; later rows keep their {} criteria. */
/** CAS-1425: a v2 agent with no styles admits nothing, so the default seed is genuinely wide open — every style
 * in the app's TASTE_SHORT (ONE_AGENT_SETUP_STYLES), bar 0, all three alert windows on. */
const V2_STYLES = ["Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama", "Family",
  "Fantasy", "History", "Horror", "Music", "Mystery", "Romance", "Science Fiction", "Thriller", "War", "Western",
  "TV Movie"];
const V2_AGENT_CRITERIA = () => ({
  v: 2,
  styles: Object.fromEntries(V2_STYLES.map(s => [s, { bar: 0, al: { cinema: true, rent: true, stream: true } }])),
  combo: {}, seenAdj: {}, seenAdjAt: {}, dismissed: [],
});

/** Seed cascades rows straight into the account, bypassing onboarding entirely — S1 (onboarding
 * committing its own roster through complete_membership) is out of scope until CAS-1098/CAS-1099 land. */
export async function seedCascades(userId, rows){
  const { data, error } = await admin.from("cascades").insert(
    rows.map((r, i) => ({ user_id: userId, name: r.name, criteria: r.criteria || (i === 0 ? V2_AGENT_CRITERIA() : {}), active: true }))
  ).select();
  if(error) throw new Error(`seedCascades failed: ${error.message}`);
  return data;
}

/** Every non-soft-deleted cascades row currently on the server for this account. */
export async function liveCascades(userId){
  const { data, error } = await admin.from("cascades")
    .select("id,name,updated_at,deleted_at")
    .eq("user_id", userId)
    .is("deleted_at", null);
  if(error) throw new Error(`liveCascades failed: ${error.message}`);
  return data;
}

/** CAS-1425: one cascades row's criteria jsonb as the server holds it (null if the row is missing). */
export async function liveCascadeCriteria(id){
  const { data, error } = await admin.from("cascades").select("criteria").eq("id", id).maybeSingle();
  if(error) throw new Error(`liveCascadeCriteria failed: ${error.message}`);
  return data ? data.criteria : null;
}

/** CAS-1578: the user_prefs row currently on the server for this account, or null if none exists. */
export async function liveUserPrefs(userId){
  const { data, error } = await admin.from("user_prefs")
    .select("sub_services,store_services,taste,watch_windows,view,membership_completed_at")
    .eq("user_id", userId)
    .maybeSingle();
  if(error) throw new Error(`liveUserPrefs failed: ${error.message}`);
  return data;
}

/** The notify_prefs row currently on the server for this account, or null if none exists yet. */
export async function liveNotifyPrefs(userId){
  const { data, error } = await admin.from("notify_prefs")
    .select("in_app,email_on,email_address")
    .eq("user_id", userId)
    .maybeSingle();
  if(error) throw new Error(`liveNotifyPrefs failed: ${error.message}`);
  return data;
}

/** CAS-1218: how many notify_prefs rows this account actually has — a plain count (not maybeSingle, which
 * would itself error out on more than one row) so a test can assert "exactly one" survived a bootstrap race. */
export async function countNotifyPrefsRows(userId){
  const { data, error } = await admin.from("notify_prefs").select("user_id").eq("user_id", userId);
  if(error) throw new Error(`countNotifyPrefsRows failed: ${error.message}`);
  return data.length;
}

/** CAS-1218: seed a user_prefs row directly, bypassing the client entirely — the account-already-has-this
 * baseline AC1/AC6 need so that boot/reconcile never has to bootstrap-insert anything of its own. */
export async function seedUserPrefs(userId, fields){
  const { error } = await admin.from("user_prefs").insert({ user_id: userId, ...fields });
  if(error) throw new Error(`seedUserPrefs failed: ${error.message}`);
}

/** CAS-1218: seed a notify_prefs row directly, same reasoning as seedUserPrefs above. */
export async function seedNotifyPrefs(userId, fields){
  const { error } = await admin.from("notify_prefs").insert({ user_id: userId, ...fields });
  if(error) throw new Error(`seedNotifyPrefs failed: ${error.message}`);
}

/** CAS-1218: seed one agent_films row directly — the one table AC3/AC4 assert a device may never overwrite
 * real admission history on (admitted_at/admission_score are frozen the moment a film first admits). */
export async function seedAgentFilm(userId, cascadeId, movieId, fields){
  const { error } = await admin.from("agent_films")
    .insert({ user_id: userId, cascade_id: cascadeId, movie_id: String(movieId), ...fields });
  if(error) throw new Error(`seedAgentFilm failed: ${error.message}`);
}

/** The agent_films row currently on the server for this (cascade, movie), or null. */
export async function liveAgentFilm(cascadeId, movieId){
  const { data, error } = await admin.from("agent_films")
    .select("admitted_at,admission_score,admission_status,agent_sig")
    .eq("cascade_id", cascadeId).eq("movie_id", String(movieId))
    .maybeSingle();
  if(error) throw new Error(`liveAgentFilm failed: ${error.message}`);
  return data;
}

/** CAS-1218: records every REST request (GET included) this page makes to the local stack for the rest of
 * its life, each entry timestamped at request-start and again once its response actually lands — the
 * primitive the server-first invariants assert against directly (real network traffic, not app-reported
 * state) instead of trusting app code to say a write never happened. */
export function recordRestRequests(page){
  const prefix = SUPABASE_URL + "/rest/v1/";
  const requests = [];
  page.on("request", req => {
    const url = req.url();
    if(!url.startsWith(prefix)) return;
    const table = url.slice(prefix.length).split("?")[0];
    // CAS-2285: keep each write's body so a test can say what a request carried, not only which table it hit.
    let body = null;
    if(req.method() !== "GET"){ try{ body = req.postData(); }catch(e){ body = null; } }
    const entry = { method: req.method(), table, startedAt: Date.now(), finishedAt: null, body };
    requests.push(entry);
    req.response().then(() => { entry.finishedAt = Date.now(); }).catch(() => {});
  });
  return requests;
}

/** CAS-1224: usage_events and push_tokens are device telemetry, not account data — excluded only from the
 * no-table-given ("did this write any account data at all") calls below, never from a call naming one of
 * these tables directly. */
const DEVICE_TELEMETRY_TABLES = ["usage_events", "push_tokens"];

/** CAS-1218: every non-GET entry currently recorded by `requests` (as returned by recordRestRequests) for
 * one table — the "a load/render/poll must never write" invariants' own assertion primitive. Reads live off
 * the array each call, so it reflects whatever has actually happened by the time a test checks it. */
export function restWrites(requests, table){
  return requests.filter(r => r.method !== "GET" && (
    table === undefined ? !DEVICE_TELEMETRY_TABLES.includes(r.table) : r.table === table
  ));
}

/** CAS-2285: the keys of a merge_user_prefs_view request's patch (null if the request is not that rpc, or its body
 * cannot be read as {p_patch:{...}}). */
export function viewPatchKeys(r){
  if(!r || r.table !== "rpc/merge_user_prefs_view" || typeof r.body !== "string") return null;
  try{
    const p = JSON.parse(r.body).p_patch;
    return p && typeof p === "object" && !Array.isArray(p) ? Object.keys(p) : null;
  }catch(e){ return null; }
}

/** CAS-2285: CAS-2020's landing snapshot is the one legitimate write after a load settles: a
 * merge_user_prefs_view request whose patch has landing_snapshot as its ONLY key. Allowed by body, never by name. */
export function isLandingSnapshotWrite(r){
  const keys = viewPatchKeys(r);
  return !!keys && keys.length === 1 && keys[0] === "landing_snapshot";
}

/** CAS-2302: CAS-2243's activity history is the other legitimate render-time write: adjRecordToday() writes ONE
 * adjHist entry on the first render of the day, whenever the seeded verdict film yields learned pairs (so it depends on
 * the daily catalogue). Allowed only as a merge_user_prefs_view patch whose ONLY key is adjHist, by body, never by name. */
export function isAdjHistWrite(r){
  const keys = viewPatchKeys(r);
  return !!keys && keys.length === 1 && keys[0] === "adjHist";
}

/** The one-time code a real sign-in would have emailed — fetched via the admin API instead of standing up
 * a mail-capture dependency this suite has no other use for. */
export async function fetchOtp(email){
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if(error) throw new Error(`generateLink(${email}) failed: ${error.message}`);
  const code = data && data.properties && data.properties.email_otp;
  if(!code) throw new Error(`generateLink(${email}) returned no email_otp`);
  return code;
}

/** Route config.js at the LOCAL stack instead of production — the one test-only config injection point
 * the ticket asks for; never the real project.js this script never touches (config.js on disk carries the
 * live keys, untouched). Then a fresh boot with nothing remembered, same shape as tests/e2e/helpers.mjs's
 * own freshApp(), which 404s config.js instead for the guest-mode smoke suite. */
export async function gotoIntegrityFresh(page){
  await page.route("**/config.js", route => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `window.CASCADE_CONFIG = { SUPABASE_URL: ${JSON.stringify(SUPABASE_URL)}, SUPABASE_ANON_KEY: ${JSON.stringify(ANON_KEY)} };`,
  }));
  await page.goto("/index.html");
  await page.evaluate(() => { try{ localStorage.clear(); }catch(e){} });
  await page.goto("/index.html");
  // MOVIES/flowStart are top-level lexical bindings, not window properties — see tests/e2e/helpers.mjs's
  // own gotoFresh() for why this waits on the bare names rather than window.*.
  await page.waitForFunction(() => typeof flowStart === "function" && Array.isArray(MOVIES));
  return page;
}

/** Sign in from the front door (CAS-186's #splashLogin) — the door a RETURNING/existing account uses.
 * Deliberately not onboarding's own membScreen path (tests/e2e/helpers.mjs's toListing()), which is for a
 * brand new device with no account yet (S1, out of scope here). */
export async function signInFromSplash(page, email){
  await page.locator("#splashLogin").click();
  await completeAuthModalSignIn(page, email);
}

/** The same sign-in, but opened through the app's own Account entry point (window.openAccountAuth) instead of the
 * front door. For a tab that was just signed out WITHOUT a reload (CAS-2317 case 3): the onboarding flow is then
 * on screen and covers #splashLogin, so the splash button cannot be clicked, while the auth modal still opens. */
export async function signInFromAccountEntry(page, email){
  await page.evaluate(() => window.openAccountAuth());
  await completeAuthModalSignIn(page, email);
}

async function completeAuthModalSignIn(page, email){
  await expect(page.locator("#authSignedOut")).toBeVisible();
  await page.locator("#authEmail").fill(email);
  await page.locator("#authContinue").click();
  await expect(page.locator("#authVerify")).toBeVisible({ timeout: 30_000 });
  // CAS-2278: a user holds one live magic-link code, so two contexts signing in as the same user at once
  // (server-first AC5) can each mint a code that voids the other's before it is typed. Mint a fresh code and
  // retry instead of waiting out the full 30s on a code that was already replaced.
  for(let attempt = 1; attempt <= 4; attempt++){
    const code = await fetchOtp(email);
    await page.locator("#authCode").fill(code);
    await page.locator("#authVerifyBtn").click();
    const closed = await expect(page.locator("#authModal.open")).toBeHidden({ timeout: attempt < 4 ? 8_000 : 30_000 })
      .then(() => true, () => false);
    if(closed) break;
    if(attempt === 4) await expect(page.locator("#authModal.open")).toBeHidden({ timeout: 1_000 });
  }
  await expect.poll(() => page.evaluate(() => window.CascadeAuth.status), { timeout: 30_000 }).toBe("signed-in");
}

/** Sign out through the real Account-screen control — S3 exists specifically because a sign-out/sign-in
 * cycle on the SAME context is the 2026-09-30 incident's exact shape, so this has to be a real sign-out,
 * not a state reset. */
export async function signOutFromAccount(page){
  await page.evaluate(() => window.openAccountAuth());
  await expect(page.locator("#authSignedIn")).toBeVisible();
  // CAS-1100: the sign-out button confirms first ("Some changes haven't saved yet. Sign out anyway?") if the
  // acctOp queue still owes a write — e.g. a background agent_films admission push still in flight. Playwright
  // auto-dismisses an unhandled dialog, which would read as "no, stay signed in" and hang this forever, so
  // accept it the way a tester who already clicked Sign out would.
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#authSignOut").click();
  await expect.poll(() => page.evaluate(() => window.CascadeAuth.status), { timeout: 15_000 }).toBe("signed-out");
}

/** An authenticated supabase-js client for one real test user, with no browser involved — S13 (CAS-1102)
 * asserts on a database TRIGGER, not app behaviour, so it drives the same anon-key REST path the app's own
 * client uses (verifyOtp with type:'email', matching app_template.html's own call) directly rather than
 * through a page. Never routed into a browser context. */
export async function signInDirect(email){
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const code = await fetchOtp(email);
  const { error } = await client.auth.verifyOtp({ email, token: code, type: "email" });
  if(error) throw new Error(`signInDirect(${email}) failed: ${error.message}`);
  return client;
}

/** The real email_has_account(p_email) RPC, called the same way the app itself does — anon key, no
 * session — rather than through the service_role `admin` client, which the migration never grants EXECUTE
 * on this function to. */
export async function emailHasAccount(email){
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.rpc("email_has_account", { p_email: email });
  if(error) throw new Error(`email_has_account(${email}) failed: ${error.message}`);
  return data;
}

// CAS-2141: CAS-2104 lists a genre row on Taste only when it is on in one of the member's OWN lists, and freezes that
// listing when Taste opens. A seeded account has no stored own list (oamMoodsListReal() then returns fresh in-memory
// copies of Cinema releases alone, which is not an own list), so mutating oaOwnLists() was a no-op and Drama stayed in
// 'Genres in none of your lists'. Store one real own list with every genre on, BEFORE opening Taste.
// CAS-2151: the genres are picked EXPLICITLY ([...ALL_GENRES]) because since CAS-2149 Taste counts only genres a list
// explicitly picks; an empty styles array no longer means "every genre".
export async function giveAccountAnOwnListWithEveryGenre(page){
  await page.evaluate(() => {
    const own = { ...oamMoodDefaultFields(), id: "t-cas2141-all-genres", name: "Every genre", styles: [...ALL_GENRES] };
    watchMoods = [...oamMoodsListReal().map(m => ({ ...m })), own];
    pushViewField("moods", watchMoods.map(m => ({ ...m })));
    invalidateComputeCaches();
  });
  const n = await page.evaluate(() => oaOwnLists().length);
  if(n < 1) throw new Error("giveAccountAnOwnListWithEveryGenre: no own list after storing one");
}
