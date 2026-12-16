// CAS-2186: when Resend refuses to send because the account's daily email allowance is used up, Supabase answers
// POST /auth/v1/otp with a 5xx carrying the provider's message ("You have reached your daily email sending quota").
// Waiting 60 seconds for a code box or 8 minutes for an email then wastes the run and says nothing useful, so the real-site
// check stops at once, names the cause, and records its cases Blocked (never Pass). Kept free of Playwright so a unit test
// can drive the same code the specs use.

export const ALLOWANCE_MARK = "EMAIL ALLOWANCE USED UP";
const QUOTA_RE = /daily email sending quota|email sending quota|reached your daily/i;

/** True when this answer to a sign-in code request is the email provider refusing because the allowance is used up. */
export function isAllowanceRefusal(status, text){
  return status >= 500 && QUOTA_RE.test(String(text || ""));
}

export function allowanceError(call){
  return new Error(`${ALLOWANCE_MARK}: the email provider refused to send the sign-in code (HTTP ${call && call.status}${call && call.msg ? ` "${String(call.msg).slice(0, 120)}"` : ""}). Not an app failure; the real-email checks are Blocked until the allowance resets or is raised.`);
}

/** The first code request this run that the provider refused for the allowance, or undefined. */
export function allowanceCall(otpCalls){
  return otpCalls.find(c => c.allowance);
}

/**
 * Wait for `isVisible()` to be true, but throw the allowance error as soon as a code request was refused for the allowance.
 * Polls every `pollMs`; gives up with `timeoutMsg` after `timeoutMs`.
 */
export async function waitForCodeBox(isVisible, otpCalls, { timeoutMs = 60_000, pollMs = 250, timeoutMsg = "no code box appeared" } = {}){
  const end = Date.now() + timeoutMs;
  for(;;){
    const hit = allowanceCall(otpCalls);
    if(hit) throw allowanceError(hit);
    if(await isVisible()) return;
    if(Date.now() >= end) throw new Error(timeoutMsg);
    await new Promise(r => setTimeout(r, pollMs));
  }
}

/** Throw the allowance error if a code request this run was refused for it. Called from inside the email wait loops. */
export function assertAllowanceAvailable(otpCalls){
  const hit = allowanceCall(otpCalls);
  if(hit) throw allowanceError(hit);
}

/** Record one code request (any status) into `otpCalls`, flagging an allowance refusal. */
export function recordOtpCall(otpCalls, status, body){
  const text = body && typeof body === "object" ? [body.msg, body.message, body.error_description, body.error].filter(Boolean).join(" ") : String(body || "");
  const call = { at: new Date().toISOString().slice(11, 19) + "Z", ms: Date.now(), status, code: String((body && body.error_code) || ""), msg: text, allowance: isAllowanceRefusal(status, text) };
  otpCalls.push(call);
  return call;
}

/** The line each spec prints at the end of its run; the workflow adds them up. */
export function codesLine(label, otpCalls){
  return `[smoke] sign-in codes requested (${label}): ${otpCalls.length}`;
}
