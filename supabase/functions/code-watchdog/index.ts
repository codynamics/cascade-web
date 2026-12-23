// CAS-1757: entry point for the watchdog. Called every minute by pg_cron + pg_net with the service-role key.
// NOT deployed by the worker (Lee-gated). Secrets: CODE_WATCH_EXCLUDE (optional), CASCADE_ALERT_TO, RESEND_API_KEY,
// CASCADE_AUTH_FROM/CASCADE_EMAIL_FROM, APNS_*.
import { alertEnvFromDeno, isServiceRoleAuth, type CodeRequestRow } from "../_shared/code_watch.ts";
import { runWatchdog } from "./handler.ts";

const get = (k: string) => Deno.env.get(k) || undefined;

Deno.serve(async (req) => {
  const env = alertEnvFromDeno(get);
  // Only the service role may trigger a run (CAS-2335: by role, not exact string; the gateway verifies the signature).
  if (!isServiceRoleAuth(req.headers.get("authorization"), env.serviceKey)) return new Response("unauthorized", { status: 401 });
  const base = env.supabaseUrl.replace(/\/$/, "");
  const h = { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, "Content-Type": "application/json" };
  try {
    const out = await runWatchdog({
      fetch: (u, i) => fetch(u, i),
      alertEnv: env,
      excludeEnv: get("CODE_WATCH_EXCLUDE"),
      loadRecent: async (since) => {
        const r = await fetch(`${base}/rest/v1/code_requests?alerted_at=is.null&requested_at=gt.${encodeURIComponent(since)}&select=id,email,requested_at,send_error,delivery_status,verified_at,alerted_at`, { headers: h });
        if (!r.ok) throw new Error(`load HTTP ${r.status}`);
        return (await r.json()) as CodeRequestRow[];
      },
      markAlerted: async (ids, reason, at) => {
        const r = await fetch(`${base}/rest/v1/code_requests?id=in.(${ids.join(",")})`, {
          method: "PATCH", headers: { ...h, Prefer: "return=minimal" },
          body: JSON.stringify({ alerted_at: at, alert_reason: reason }),
        });
        if (!r.ok) throw new Error(`mark HTTP ${r.status}`);
      },
    });
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  } catch (e) {
    console.log(`[code-watchdog] failed: ${(e as Error).message}`);
    return new Response("error", { status: 500 });
  }
});
