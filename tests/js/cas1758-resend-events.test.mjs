// CAS-1758: Resend delivery feed. Real handler, injected fakes (no network, no Supabase).
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleResendEvent } from "../../supabase/functions/resend-events/handler.ts";

const SECRET_BYTES = Buffer.from("resend-test-webhook-secret-01234");
const SECRET = "whsec_" + SECRET_BYTES.toString("base64");
const NOW = Date.parse("2026-11-30T10:00:00Z");

async function signed(body, { secretBytes = SECRET_BYTES, omit = false } = {}) {
  const id = "msg_r1", ts = Math.floor(NOW / 1000);
  const key = await webcrypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = Buffer.from(await webcrypto.subtle.sign("HMAC", key, Buffer.from(`${id}.${ts}.${body}`))).toString("base64");
  const headers = omit ? {} : { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${mac}` };
  return new Request("https://x.test/hook", { method: "POST", body, headers });
}
const ev = (type, emailId = "re-1", extra = {}) =>
  JSON.stringify({ type, created_at: "2026-11-30T09:59:58Z", data: { email_id: emailId, ...extra } });

async function setup(rowOver = {}) {
  const row = { id: "r1", email: "new.person@icloud.com", requested_at: "2026-11-30T09:59:00Z", send_error: null, delivery_status: null, verified_at: null, alerted_at: null, ...rowOver };
  const writes = [], calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.includes("/auth/v1/admin/users")) return new Response(JSON.stringify({ users: [{ id: "u", email: "lee@codynamics.com.au" }] }));
    if (url.includes("/rest/v1/push_tokens")) return new Response(JSON.stringify([{ device_token: "tok" }]));
    if (url.includes("push.apple.com")) return new Response("", { status: 200 });
    return new Response("{}", { status: 200 });
  };
  const pushes = () => calls.filter((u) => u.includes("push.apple.com")).length;
  const kp = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const key = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64");
  const deps = {
    webhookSecret: SECRET, fetch, now: () => NOW,
    alertEnv: { supabaseUrl: "https://p.test", serviceKey: "svc", alertTo: "lee@codynamics.com.au", apnsKeyId: "K", apnsTeamId: "T", apnsAuthKey: key, apnsBundleId: "au.t" },
    findByResendId: async (id) => (id === "re-1" ? row : null),
    updateRow: async (id, patch) => { writes.push({ id, patch }); Object.assign(row, patch); },
  };
  return { row, writes, pushes, deps };
}

test("CAS-1758 AC2.1: bad signature -> 401, nothing changes", async () => {
  for (const req of [
    await signed(ev("email.delivered"), { omit: true }),
    await signed(ev("email.delivered"), { secretBytes: Buffer.from("another-secret-yyyyyyyyyyyyyyyyy") }),
  ]) {
    const { writes, pushes, deps } = await setup();
    assert.equal((await handleResendEvent(req, deps)).status, 401);
    assert.equal(writes.length, 0);
    assert.equal(pushes(), 0);
  }
});

test("CAS-1758 AC2.2: delivered sets delivery_status", async () => {
  const { row, deps } = await setup();
  assert.equal((await handleResendEvent(await signed(ev("email.delivered")), deps)).status, 200);
  assert.equal(row.delivery_status, "delivered");
  assert.equal(row.delivery_at, "2026-11-30T09:59:58Z");
});

test("CAS-1758 AC2.3: later delivery_delayed does not overwrite delivered", async () => {
  const { row, writes, pushes, deps } = await setup();
  await handleResendEvent(await signed(ev("email.delivered")), deps);
  const n = writes.length;
  await handleResendEvent(await signed(ev("email.delivery_delayed")), deps);
  assert.equal(row.delivery_status, "delivered");
  assert.equal(writes.length, n);
  assert.equal(pushes(), 0);
});

test("CAS-1758 AC2.4: bounced pushes once and sets alerted_at; second bounced does not push again", async () => {
  const { row, pushes, deps } = await setup();
  const body = ev("email.bounced", "re-1", { bounce: { message: "mailbox full" } });
  await handleResendEvent(await signed(body), deps);
  assert.equal(pushes(), 1);
  assert.ok(row.alerted_at);
  assert.equal(row.alert_reason, "Resend bounced - mailbox full");
  await handleResendEvent(await signed(body), deps);
  assert.equal(pushes(), 1);
});

test("CAS-1758 AC2.5: unknown email_id -> 200, no writes", async () => {
  const { writes, pushes, deps } = await setup();
  assert.equal((await handleResendEvent(await signed(ev("email.bounced", "other")), deps)).status, 200);
  assert.equal(writes.length, 0);
  assert.equal(pushes(), 0);
});

test("CAS-1758 AC2.6: excluded address never pushes (status still recorded)", async () => {
  const { row, pushes, deps } = await setup({ email: "lee+test1@codynamics.com.au" });
  await handleResendEvent(await signed(ev("email.bounced")), deps);
  assert.equal(pushes(), 0);
  assert.equal(row.delivery_status, "bounced");
  assert.equal(row.alerted_at, null);
});
