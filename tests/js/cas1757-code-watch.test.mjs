// CAS-1757: code watch. Runs the real edge-function handlers (plain TS, imported directly by Node) against
// injected fakes: no network, no Supabase. AC2.1-2.6 plus the migration / app-call checks (AC3 text, AC4).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { handleSendCodeEmail } from "../../supabase/functions/send-code-email/handler.ts";
import { runWatchdog } from "../../supabase/functions/code-watchdog/handler.ts";
import {
  renderCodeEmail, selectAlertable, isServiceRoleAuth, excludeRegex, DEFAULT_EXCLUDE,
} from "../../supabase/functions/_shared/code_watch.ts";

const SECRET_BYTES = Buffer.from("cascade-test-hook-secret-0123456");
const SECRET = "v1,whsec_" + SECRET_BYTES.toString("base64");
const TOKEN = "48215903";
const NOW = Date.parse("2026-11-30T10:00:00Z");

async function signed(body, { secretBytes = SECRET_BYTES, ts = Math.floor(NOW / 1000), omit = false } = {}) {
  const id = "msg_test1";
  const key = await webcrypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = Buffer.from(await webcrypto.subtle.sign("HMAC", key, Buffer.from(`${id}.${ts}.${body}`))).toString("base64");
  const headers = omit ? {} : { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${mac}` };
  return new Request("https://x.test/hook", { method: "POST", body, headers });
}

async function apnsKeyB64() {
  const kp = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const der = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", kp.privateKey));
  return der.toString("base64");
}

async function makeEnv(overrides = {}) {
  return {
    supabaseUrl: "https://proj.test", serviceKey: "svc", alertTo: "lee@codynamics.com.au",
    resendKey: "re_key", from: "Cascade <auth@cascademovies.com>",
    apnsKeyId: "KID", apnsTeamId: "TEAM", apnsAuthKey: await apnsKeyB64(), apnsBundleId: "au.test", ...overrides,
  };
}

// A fetch fake: records every call; Resend result is configurable; APNs/supabase lookups succeed.
function fakeFetch({ resendStatus = 200 } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.startsWith("https://api.resend.com")) {
      return new Response(JSON.stringify(resendStatus < 300 ? { id: "resend-1" } : { message: "boom" }), { status: resendStatus });
    }
    if (url.includes("/auth/v1/admin/users")) return new Response(JSON.stringify({ users: [{ id: "u-lee", email: "lee@codynamics.com.au" }] }));
    if (url.includes("/rest/v1/push_tokens")) return new Response(JSON.stringify([{ device_token: "devtok" }]));
    if (url.includes("push.apple.com")) return new Response("", { status: 200 });
    return new Response("{}", { status: 404 });
  };
  f.calls = calls;
  f.pushes = () => calls.filter((c) => c.url.includes("push.apple.com"));
  return f;
}

function sendDeps(extra = {}) {
  const rows = [];
  const f = extra.fetch || fakeFetch();
  return makeEnv().then((alertEnv) => ({
    rows, f,
    deps: { hookSecret: SECRET, resendKey: "re_key", from: alertEnv.from, fetch: f, alertEnv, now: () => NOW, insertRow: async (r) => { rows.push(r); }, ...extra },
  }));
}

const payload = JSON.stringify({ user: { id: "u1", email: "new.person@icloud.com" }, email_data: { token: TOKEN, email_action_type: "signup" } });

test("CAS-1757 AC2.1: bad or missing signature -> 401 and no row", async () => {
  for (const req of [
    await signed(payload, { omit: true }),
    await signed(payload, { secretBytes: Buffer.from("a-different-secret-xxxxxxxxxxxxxx") }),
  ]) {
    const { rows, f, deps } = await sendDeps();
    const res = await handleSendCodeEmail(req, deps);
    assert.equal(res.status, 401);
    assert.equal(rows.length, 0);
    assert.equal(f.calls.length, 0, "nothing is sent for an unsigned request");
  }
});

test("CAS-1757 AC2.2: subject and HTML equal the Supabase template byte-for-byte, token substituted", async () => {
  const expectedHtml =
    `<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:0 0 12px">${TOKEN}</p>` +
    `<p>That's your Cascade sign-in code. Enter it in Cascade to sign in. It expires shortly and can only be used once.</p>` +
    `<p>If you did not ask to sign in, ignore this email.</p>`;
  assert.deepEqual(renderCodeEmail(TOKEN), { subject: "Your Cascade sign-in code", html: expectedHtml });
  const { rows, f, deps } = await sendDeps();
  const res = await handleSendCodeEmail(await signed(payload), deps);
  assert.equal(res.status, 200);
  const sent = JSON.parse(f.calls.find((c) => c.url.startsWith("https://api.resend.com")).init.body);
  assert.equal(sent.subject, "Your Cascade sign-in code");
  assert.equal(sent.html, expectedHtml);
  assert.deepEqual(sent.to, ["new.person@icloud.com"]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].resend_id, "resend-1");
  assert.equal(rows[0].send_error, null);
  assert.equal(rows[0].kind, "signup");
});

test("CAS-1757 AC2.3: Resend 500 -> row with send_error, a push is attempted, hook returns an error", async () => {
  const { rows, f, deps } = await sendDeps({ fetch: fakeFetch({ resendStatus: 500 }) });
  const res = await handleSendCodeEmail(await signed(payload), deps);
  assert.equal(res.status, 500);
  assert.ok((await res.json()).error.message);
  assert.equal(rows.length, 1);
  assert.match(rows[0].send_error, /500/);
  assert.equal(rows[0].resend_id, null);
  const pushes = f.pushes();
  assert.equal(pushes.length, 1, "APNs push attempted");
  const body = JSON.parse(pushes[0].init.body);
  assert.equal(body.aps.alert.title, "Sign-in code problem");
  assert.match(body.aps.alert.body, /^new\.person@icloud\.com: send failed: Resend HTTP 500$/);
});

const row = (over = {}) => ({
  id: "r" + Math.random(), email: "someone@icloud.com", requested_at: new Date(NOW - 4 * 60e3).toISOString(),
  send_error: null, delivery_status: null, verified_at: null, alerted_at: null, ...over,
});
const ex = excludeRegex(undefined);
const pick = (r) => selectAlertable([r], NOW, ex).map((x) => x.reason);

test("CAS-1757 AC2.4: watchdog selection", () => {
  assert.deepEqual(pick(row({ requested_at: new Date(NOW - (3 * 60e3 - 1000)).toISOString() })), [], "2m59s -> no alert");
  assert.equal(pick(row({ requested_at: new Date(NOW - (3 * 60e3 + 1000)).toISOString() })).length, 1, "3m01s -> alert");
  assert.deepEqual(pick(row({ verified_at: new Date(NOW).toISOString() })), [], "verified");
  assert.deepEqual(pick(row({ email: "lee+qa1@codynamics.com.au" })), [], "excluded (canary / QA)");
  assert.deepEqual(pick(row({ email: "appreview@codynamics.com.au" })), [], "excluded (app review)");
  assert.deepEqual(pick(row({ alerted_at: new Date(NOW).toISOString() })), [], "already alerted");
  assert.deepEqual(pick(row({ requested_at: new Date(NOW - 61 * 60e3).toISOString() })), [], "older than 1 hour");
  assert.deepEqual(pick(row({ send_error: "Resend HTTP 500", requested_at: new Date(NOW - 5e3).toISOString() })), ["send failed: Resend HTTP 500"], "send_error -> immediate");
  assert.deepEqual(pick(row({ delivery_status: "delivered" })), ["code not used after 3 min (Resend: delivered)"]);
  assert.deepEqual(pick(row()), ["code not used after 3 min (Resend: no report)"]);
  assert.equal(excludeRegex("^only-this@x\\.com$").test("lee+a@codynamics.com.au"), false, "CODE_WATCH_EXCLUDE overrides the default");
  assert.ok(new RegExp(DEFAULT_EXCLUDE).test("lee+canary@codynamics.com.au"));
});

test("CAS-1757 AC2.5: two rows for the same email produce one push; rows are all marked", async () => {
  const f = fakeFetch();
  const marked = [];
  const rows = [row({ id: "a" }), row({ id: "b", email: "Someone@iCloud.com" }), row({ id: "c", email: "other@icloud.com" })];
  const out = await runWatchdog({
    fetch: f, alertEnv: await makeEnv(), now: () => NOW,
    loadRecent: async () => rows,
    markAlerted: async (ids, reason, at) => { marked.push({ ids, reason, at }); },
  });
  assert.equal(out.pushes, 2);
  assert.equal(f.pushes().length, 2, "one push per address");
  assert.deepEqual(marked.map((m) => m.ids), [["a", "b"], ["c"]]);
  assert.ok(marked.every((m) => m.at === new Date(NOW).toISOString() && /^code not used/.test(m.reason)));
});

test("CAS-1757 AC2.6: no log line contains the token", async () => {
  const lines = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of Object.keys(orig)) console[k] = (...a) => lines.push(a.map(String).join(" "));
  try {
    // happy path, Resend failure, insert failure and a push-config gap: every branch that logs.
    for (const extra of [{}, { fetch: fakeFetch({ resendStatus: 500 }) }, { insertRow: async () => { throw new Error("db down"); } }]) {
      const { deps } = await sendDeps(extra);
      await handleSendCodeEmail(await signed(payload), deps);
    }
    const noApns = await sendDeps({ fetch: fakeFetch({ resendStatus: 500 }) });
    noApns.deps.alertEnv = { ...noApns.deps.alertEnv, apnsAuthKey: undefined };
    await handleSendCodeEmail(await signed(payload), noApns.deps);
  } finally {
    Object.assign(console, orig);
  }
  assert.ok(lines.length > 0, "the test exercised at least one logging branch");
  assert.ok(lines.every((l) => !l.includes(TOKEN)), "token leaked into: " + lines.find((l) => l.includes(TOKEN)));
});

test("CAS-1757 AC3/AC4 (text): migration shape, schema mirror, and the app calls mark_code_verified on success", () => {
  const mig = readFileSync(new URL("../../supabase/migrations/0019_code_requests.sql", import.meta.url), "utf8");
  const schema = readFileSync(new URL("../../supabase/schema.sql", import.meta.url), "utf8");
  for (const src of [mig, schema]) {
    assert.match(src, /create table if not exists public\.code_requests/);
    assert.match(src, /alter table public\.code_requests enable row level security/);
    assert.match(src, /code_requests_select_admin/);
    assert.match(src, /grant execute on function public\.mark_code_verified\(\) to authenticated/);
  }
  assert.match(mig, /cron\.schedule\(\s*'code-watchdog',\s*'\* \* \* \* \*'/);
  assert.match(mig, /insert into public\.schema_migrations \(version\) values \('0019'\) on conflict do nothing;/);
  const app = readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");
  const start = app.indexOf("api.verifyEmailCode = async");
  const fn = app.slice(start, app.indexOf("Reflect the current session", start));
  const okAt = fn.indexOf("if(!error)");
  assert.ok(okAt > 0 && fn.indexOf("mark_code_verified") > okAt, "call sits inside the success branch of verifyEmailCode");
  assert.ok(fn.indexOf("mark_code_verified") < fn.indexOf("return { ok: true }"));
});

test("CAS-2335: isServiceRoleAuth authorises by role, not exact key match", () => {
  const jwt = (role) => "h." + Buffer.from(JSON.stringify({ role })).toString("base64url") + ".s";
  assert.equal(isServiceRoleAuth(`Bearer ${jwt("service_role")}`, "different-key"), true);
  assert.equal(isServiceRoleAuth("Bearer exact-key", "exact-key"), true);
  assert.equal(isServiceRoleAuth(`Bearer ${jwt("anon")}`, "k"), false);
  assert.equal(isServiceRoleAuth(`Bearer ${jwt("authenticated")}`, "k"), false);
  assert.equal(isServiceRoleAuth("Bearer not-a-jwt", "k"), false);
  assert.equal(isServiceRoleAuth("Bearer h.!!!.s", "k"), false);
  assert.equal(isServiceRoleAuth(null, "k"), false);
  assert.equal(isServiceRoleAuth("Bearer ", ""), false);
});
