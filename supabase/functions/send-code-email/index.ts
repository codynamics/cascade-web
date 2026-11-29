// CAS-1757: entry point for the Send Email hook. NOT deployed or registered by the worker (Lee-gated).
// Deploy with --no-verify-jwt (Supabase Auth sends a Standard Webhooks signature, not a JWT).
// Secrets: SEND_EMAIL_HOOK_SECRET, RESEND_API_KEY, CASCADE_AUTH_FROM (falls back to CASCADE_EMAIL_FROM),
// CASCADE_ALERT_TO, APNS_KEY_ID/APNS_TEAM_ID/APNS_AUTH_KEY/APNS_BUNDLE_ID.
import { alertEnvFromDeno } from "../_shared/code_watch.ts";
import { handleSendCodeEmail } from "./handler.ts";

const get = (k: string) => Deno.env.get(k) || undefined;

Deno.serve((req) => {
  const alertEnv = alertEnvFromDeno(get);
  return handleSendCodeEmail(req, {
    hookSecret: get("SEND_EMAIL_HOOK_SECRET"),
    resendKey: alertEnv.resendKey,
    from: alertEnv.from,
    fetch: (u, i) => fetch(u, i),
    alertEnv,
    insertRow: async (row) => {
      const r = await fetch(`${alertEnv.supabaseUrl.replace(/\/$/, "")}/rest/v1/code_requests`, {
        method: "POST",
        headers: {
          apikey: alertEnv.serviceKey, Authorization: `Bearer ${alertEnv.serviceKey}`,
          "Content-Type": "application/json", Prefer: "return=minimal",
        },
        body: JSON.stringify(row),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    },
  });
});
