// CAS-1758: entry point for the Resend webhook. Deploy with --no-verify-jwt (Resend sends a Svix signature, not a JWT).
// NOT deployed by the worker (Lee-gated). Secrets: RESEND_WEBHOOK_SECRET, CODE_WATCH_EXCLUDE (optional),
// CASCADE_ALERT_TO, RESEND_API_KEY, CASCADE_AUTH_FROM/CASCADE_EMAIL_FROM, APNS_*.
import { alertEnvFromDeno, type CodeRequestRow } from "../_shared/code_watch.ts";
import { handleResendEvent } from "./handler.ts";

const get = (k: string) => Deno.env.get(k) || undefined;

Deno.serve(async (req) => {
  const env = alertEnvFromDeno(get);
  const base = env.supabaseUrl.replace(/\/$/, "");
  const h = { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, "Content-Type": "application/json" };
  try {
    return await handleResendEvent(req, {
      webhookSecret: get("RESEND_WEBHOOK_SECRET"),
      fetch: (u, i) => fetch(u, i),
      alertEnv: env,
      excludeEnv: get("CODE_WATCH_EXCLUDE"),
      findByResendId: async (id) => {
        const r = await fetch(`${base}/rest/v1/code_requests?resend_id=eq.${encodeURIComponent(id)}&select=id,email,requested_at,send_error,delivery_status,verified_at,alerted_at&limit=1`, { headers: h });
        if (!r.ok) throw new Error(`load HTTP ${r.status}`);
        const rows = (await r.json()) as CodeRequestRow[];
        return rows[0] ?? null;
      },
      updateRow: async (id, patch) => {
        const r = await fetch(`${base}/rest/v1/code_requests?id=eq.${encodeURIComponent(id)}`, {
          method: "PATCH", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(patch),
        });
        if (!r.ok) throw new Error(`update HTTP ${r.status}`);
      },
    });
  } catch (e) {
    console.log(`[resend-events] failed: ${(e as Error).message}`);
    return new Response("error", { status: 500 });
  }
});
