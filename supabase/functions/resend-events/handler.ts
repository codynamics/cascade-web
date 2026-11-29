// CAS-1758: Resend delivery feed. Resend webhook (Svix-signed) -> code_requests.delivery_status, and an
// immediate push to Lee on bounced / failed / delivery_delayed. The push helper is CAS-1757's alertLee (imported).
import { alertLee, excludeRegex, verifyStandardWebhook, type AlertEnv, type CodeRequestRow, type FetchFn } from "../_shared/code_watch.ts";

export const FINAL_STATUSES = ["delivered", "bounced", "failed", "complained"];
export const HANDLED_EVENTS = ["sent", "delivered", "delivery_delayed", "bounced", "complained", "failed"];
const ALERT_STATUSES = ["bounced", "failed", "delivery_delayed"];

export interface ResendEventsDeps {
  webhookSecret?: string;
  fetch: FetchFn;
  alertEnv: AlertEnv;
  excludeEnv?: string;
  findByResendId: (resendId: string) => Promise<CodeRequestRow | null>;
  updateRow: (id: string, patch: Record<string, string | null>) => Promise<void>;
  now?: () => number;
}

export async function handleResendEvent(req: Request, d: ResendEventsDeps): Promise<Response> {
  const raw = await req.text();
  // Svix signs exactly like Standard Webhooks; only the header names differ.
  const h = new Headers();
  for (const k of ["id", "timestamp", "signature"]) {
    const v = req.headers.get(`svix-${k}`);
    if (v) h.set(`webhook-${k}`, v);
  }
  const nowMs = d.now ? d.now() : Date.now();
  if (!(await verifyStandardWebhook(raw, h, d.webhookSecret, nowMs))) {
    return new Response("invalid signature", { status: 401 });
  }
  let ev: { type?: string; created_at?: string; data?: { email_id?: string; bounce?: { message?: string } } };
  try {
    ev = JSON.parse(raw);
  } catch {
    return new Response("ok", { status: 200 });
  }
  const status = (ev.type || "").replace(/^email\./, "");
  const emailId = ev.data?.email_id;
  if (!ev.type?.startsWith("email.") || !HANDLED_EVENTS.includes(status) || !emailId) return new Response("ok", { status: 200 });

  const row = await d.findByResendId(emailId);
  if (!row) return new Response("ok", { status: 200 }); // alert / invite / contact emails

  // Never move a row backwards: a final status stays.
  if (FINAL_STATUSES.includes(row.delivery_status || "")) return new Response("ok", { status: 200 });

  const patch: Record<string, string | null> = {
    delivery_status: status,
    delivery_at: ev.created_at || new Date(nowMs).toISOString(),
  };
  if (ALERT_STATUSES.includes(status) && !row.alerted_at && !excludeRegex(d.excludeEnv).test(row.email)) {
    const detail = ev.data?.bounce?.message;
    const reason = `Resend ${status}${detail ? ` - ${detail}` : ""}`;
    patch.alerted_at = new Date(nowMs).toISOString();
    patch.alert_reason = reason;
    await d.updateRow(row.id, patch); // mark first: a retried event must not push twice
    await alertLee(d.alertEnv, d.fetch, row.email, reason);
    return new Response("ok", { status: 200 });
  }
  await d.updateRow(row.id, patch);
  return new Response("ok", { status: 200 });
}
