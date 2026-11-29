// CAS-1757: Supabase Auth "Send Email" hook. Verifies the Standard Webhooks signature, sends the sign-in code
// through Resend (same subject/body as the dashboard's "Magic link or OTP" template), and records every send in
// public.code_requests. On a Resend failure it still records the row, pushes Lee at once and returns the hook's
// error shape so the app shows its normal error. The code (email_data.token) is NEVER logged.
import { alertLee, renderCodeEmail, sendResendEmail, verifyStandardWebhook, type AlertEnv, type FetchFn } from "../_shared/code_watch.ts";

export interface SendDeps {
  hookSecret?: string;
  resendKey?: string;
  from?: string;
  fetch: FetchFn;
  insertRow: (row: Record<string, unknown>) => Promise<void>;
  alertEnv: AlertEnv;
  now?: () => number;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function handleSendCodeEmail(req: Request, d: SendDeps): Promise<Response> {
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const raw = await req.text();
  if (!(await verifyStandardWebhook(raw, req.headers, d.hookSecret, d.now?.()))) {
    return new Response("invalid signature", { status: 401 });
  }
  let payload: { user?: { id?: string; email?: string }; email_data?: { token?: string; email_action_type?: string } };
  try {
    payload = JSON.parse(raw);
  } catch {
    return json(400, { error: { http_code: 400, message: "bad payload" } });
  }
  const email = payload.user?.email;
  const token = payload.email_data?.token;
  if (!email || !token) return json(400, { error: { http_code: 400, message: "missing email or token" } });

  let resendId: string | null = null;
  let sendError: string | null = null;
  if (!d.resendKey || !d.from) {
    sendError = "send-code-email not configured (RESEND_API_KEY / CASCADE_AUTH_FROM)";
  } else {
    const { subject, html } = renderCodeEmail(token);
    const r = await sendResendEmail(d.fetch, d.resendKey, d.from, email, subject, html);
    if (r.ok) resendId = r.id ?? null;
    else sendError = r.error ?? "Resend failed";
  }

  try {
    await d.insertRow({
      email, user_id: payload.user?.id ?? null, kind: payload.email_data?.email_action_type ?? null,
      resend_id: resendId, send_error: sendError,
    });
  } catch (e) {
    console.log(`[send-code-email] code_requests insert failed: ${(e as Error).message}`);
  }

  if (sendError) {
    await alertLee(d.alertEnv, d.fetch, email, `send failed: ${sendError}`);
    return json(500, { error: { http_code: 500, message: "Could not send the sign-in code. Please try again." } });
  }
  return json(200, {});
}
