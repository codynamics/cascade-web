// CAS-1757: shared, dependency-free helpers for the code-watch functions (send-code-email, code-watchdog).
// Plain TypeScript with no Deno/npm imports, so the same file runs under Deno (edge functions) and under
// Node's built-in test runner (tests/js/cas1757-code-watch.test.mjs). Network access is always injected
// (a `fetch`-shaped function), never imported. NOTHING here may log or return the sign-in code itself.

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface CodeRequestRow {
  id: string;
  email: string;
  requested_at: string;
  send_error: string | null;
  delivery_status: string | null;
  verified_at: string | null;
  alerted_at: string | null;
}

export const DEFAULT_EXCLUDE = "^(lee\\+.*@codynamics\\.com\\.au|appreview@codynamics\\.com\\.au)$";
export const ALERT_AFTER_MS = 3 * 60 * 1000;
export const ALERT_WINDOW_MS = 60 * 60 * 1000;
export const PUSH_TITLE = "Sign-in code problem";

// ---- Supabase "Magic link or OTP" template, reproduced exactly (read from the dashboard 30 Nov 2026) ----
export const CODE_EMAIL_SUBJECT = "Your Cascade sign-in code";
const CODE_EMAIL_HTML =
  `<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:0 0 12px">{{TOKEN}}</p>` +
  `<p>That's your Cascade sign-in code. Enter it in Cascade to sign in. It expires shortly and can only be used once.</p>` +
  `<p>If you did not ask to sign in, ignore this email.</p>`;

export function renderCodeEmail(token: string): { subject: string; html: string } {
  // split/join, not replace(): a token can never be misread as a $-pattern.
  return { subject: CODE_EMAIL_SUBJECT, html: CODE_EMAIL_HTML.split("{{TOKEN}}").join(token) };
}

// ---- Standard Webhooks signature (Supabase Auth hooks) ----
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** True only when `webhook-signature` carries a valid v1 HMAC-SHA256 of `${id}.${timestamp}.${body}`. */
export async function verifyStandardWebhook(
  rawBody: string, headers: Headers, secret: string | undefined, nowMs = Date.now(), toleranceSec = 300,
): Promise<boolean> {
  if (!secret) return false;
  const id = headers.get("webhook-id");
  const ts = headers.get("webhook-timestamp");
  const sigHeader = headers.get("webhook-signature");
  if (!id || !ts || !sigHeader) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowMs / 1000 - tsNum) > toleranceSec) return false;
  let keyBytes: Uint8Array;
  try {
    keyBytes = b64ToBytes(secret.replace(/^v1,/, "").replace(/^whsec_/, ""));
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${rawBody}`)));
  const expected = bytesToB64(mac);
  for (const part of sigHeader.split(" ")) {
    const [version, sig] = part.split(",");
    if (version === "v1" && sig && timingSafeEqual(sig, expected)) return true;
  }
  return false;
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---- Watchdog selection ----
export function excludeRegex(env: string | undefined): RegExp {
  try {
    return new RegExp(env || DEFAULT_EXCLUDE, "i");
  } catch {
    return new RegExp(DEFAULT_EXCLUDE, "i");
  }
}

/** Why this row needs an alert, or null. Boundary: strictly more than 3 minutes old. */
export function alertReason(row: CodeRequestRow, nowMs: number, exclude: RegExp): string | null {
  if (row.alerted_at) return null;
  if (exclude.test(row.email)) return null;
  const age = nowMs - Date.parse(row.requested_at);
  if (!(age < ALERT_WINDOW_MS)) return null;
  if (row.send_error) return `send failed: ${row.send_error}`;
  if (!row.verified_at && age > ALERT_AFTER_MS) {
    return `code not used after 3 min (Resend: ${row.delivery_status || "no report"})`;
  }
  return null;
}

export function selectAlertable(rows: CodeRequestRow[], nowMs: number, exclude: RegExp) {
  const out: { row: CodeRequestRow; reason: string }[] = [];
  for (const row of rows) {
    const reason = alertReason(row, nowMs, exclude);
    if (reason) out.push({ row, reason });
  }
  return out;
}

/** One push per email per run: rows are grouped by lower-cased address; every row in a group is marked alerted. */
export function groupByEmail(items: { row: CodeRequestRow; reason: string }[]) {
  const groups = new Map<string, { email: string; reason: string; ids: string[] }>();
  for (const { row, reason } of items) {
    const k = row.email.toLowerCase();
    const g = groups.get(k);
    if (g) g.ids.push(row.id);
    else groups.set(k, { email: row.email, reason, ids: [row.id] });
  }
  return [...groups.values()];
}

// ---- Alert delivery: APNs push (ported from monitor/pusher.py) + Resend email fallback ----
export interface AlertEnv {
  supabaseUrl: string;
  serviceKey: string;
  alertTo: string;
  resendKey?: string;
  from?: string;
  apnsKeyId?: string;
  apnsTeamId?: string;
  apnsAuthKey?: string; // base64 of the .p8 file contents
  apnsBundleId?: string;
  apnsHost?: string;
}

function b64url(bytes: Uint8Array | string): string {
  const b = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return bytesToB64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** ES256 provider JWT for APNs token auth. The secret is a base64 .p8 (PEM text or raw DER). */
export async function mintApnsJwt(keyId: string, teamId: string, authKeyB64: string, nowSec = Math.floor(Date.now() / 1000)) {
  let raw = b64ToBytes(authKeyB64);
  const text = new TextDecoder().decode(raw);
  if (text.includes("-----BEGIN")) {
    raw = b64ToBytes(text.split("\n").filter((l) => l.trim() && !l.startsWith("-----")).join("").trim());
  }
  const key = await crypto.subtle.importKey("pkcs8", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signingInput = `${b64url(JSON.stringify({ alg: "ES256", kid: keyId }))}.${b64url(JSON.stringify({ iss: teamId, iat: nowSec }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(signingInput)));
  return `${signingInput}.${b64url(sig)}`; // WebCrypto already returns raw r||s, which is what JWS ES256 wants
}

function restHeaders(env: AlertEnv) {
  return { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, Accept: "application/json" };
}

async function findAlertTokens(env: AlertEnv, f: FetchFn): Promise<string[]> {
  const target = env.alertTo.toLowerCase();
  const base = env.supabaseUrl.replace(/\/$/, "");
  let userId: string | null = null;
  for (let page = 1; page <= 20 && !userId; page++) {
    const r = await f(`${base}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: restHeaders(env) });
    if (!r.ok) throw new Error(`user lookup HTTP ${r.status}`);
    const data = await r.json();
    const users: { id: string; email?: string }[] = (Array.isArray(data) ? data : data.users) || [];
    userId = users.find((u) => (u.email || "").toLowerCase() === target)?.id ?? null;
    if (users.length < 200) break;
  }
  if (!userId) return [];
  const r = await f(`${base}/rest/v1/push_tokens?select=device_token&user_id=eq.${encodeURIComponent(userId)}`, { headers: restHeaders(env) });
  if (!r.ok) throw new Error(`push_tokens HTTP ${r.status}`);
  const rows: { device_token?: string }[] = await r.json();
  return rows.map((x) => x.device_token || "").filter(Boolean);
}

/** Push to every device registered to CASCADE_ALERT_TO. Never throws; returns how many devices accepted it. */
export async function sendPush(env: AlertEnv, f: FetchFn, title: string, body: string): Promise<number> {
  try {
    if (!(env.apnsKeyId && env.apnsTeamId && env.apnsAuthKey && env.apnsBundleId)) {
      console.log("[code-watch] push not configured - APNS_* unset");
      return 0;
    }
    const tokens = await findAlertTokens(env, f);
    if (!tokens.length) return 0;
    const jwt = await mintApnsJwt(env.apnsKeyId, env.apnsTeamId, env.apnsAuthKey);
    let ok = 0;
    for (const t of tokens) {
      const r = await f(`https://${env.apnsHost || "api.push.apple.com"}/3/device/${t}`, {
        method: "POST",
        headers: { authorization: `bearer ${jwt}`, "apns-topic": env.apnsBundleId, "apns-push-type": "alert", "content-type": "application/json" },
        body: JSON.stringify({ aps: { alert: { title, body }, sound: "default" } }),
      });
      if (r.ok) ok++;
    }
    return ok;
  } catch (e) {
    console.log(`[code-watch] push failed: ${(e as Error).message}`);
    return 0;
  }
}

export async function sendResendEmail(
  f: FetchFn, apiKey: string, from: string, to: string, subject: string, html: string,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  try {
    const r = await f("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html }),
    });
    if (!r.ok) return { ok: false, error: `Resend HTTP ${r.status}` };
    const j = await r.json().catch(() => ({}));
    return { ok: true, id: j?.id };
  } catch (e) {
    return { ok: false, error: `Resend request failed: ${(e as Error).message}` };
  }
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The alert itself: push (title/body fixed by the ticket) plus an email fallback. Never throws. */
export async function alertLee(env: AlertEnv, f: FetchFn, email: string, reason: string): Promise<void> {
  const body = `${email}: ${reason}`;
  await sendPush(env, f, PUSH_TITLE, body);
  if (env.resendKey && env.from && env.alertTo) {
    await sendResendEmail(f, env.resendKey, env.from, env.alertTo, PUSH_TITLE, `<p>${escapeHtml(body)}</p>`);
  }
}

export function alertEnvFromDeno(get: (k: string) => string | undefined): AlertEnv {
  return {
    supabaseUrl: get("SUPABASE_URL") || "",
    serviceKey: get("SUPABASE_SERVICE_ROLE_KEY") || "",
    alertTo: get("CASCADE_ALERT_TO") || "",
    resendKey: get("RESEND_API_KEY"),
    from: get("CASCADE_AUTH_FROM") || get("CASCADE_EMAIL_FROM"),
    apnsKeyId: get("APNS_KEY_ID"),
    apnsTeamId: get("APNS_TEAM_ID"),
    apnsAuthKey: get("APNS_AUTH_KEY"),
    apnsBundleId: get("APNS_BUNDLE_ID"),
  };
}

// CAS-2335: is this Authorization header a service-role caller? Accepts the exact env key, or a JWT whose payload
// role is "service_role". The signature is NOT checked here: the gateway already verified it (verify_jwt = true).
export function isServiceRoleAuth(header: string | null | undefined, serviceKey: string): boolean {
  if (!header || !header.startsWith("Bearer ")) return false;
  const token = header.slice(7).trim();
  if (!token) return false;
  if (serviceKey && token === serviceKey) return true;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const payload = JSON.parse(json);
    return !!payload && typeof payload === "object" && payload.role === "service_role";
  } catch {
    return false;
  }
}
