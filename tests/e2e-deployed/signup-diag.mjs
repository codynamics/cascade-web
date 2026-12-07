// CAS-2050: why a real-user sign-up sometimes stays on the Membership screen after the emailed code is entered.
// The two failures seen (staging 46b9e12 and f6d4e42, 6 Dec 2026) only said "the code was entered but the app did not
// open", which cannot tell apart (a) verifyOtp rejected the code (wrong / superseded / expired code read from the
// mailbox), (b) verifyOtp succeeded but the membership step after it (membEnsureMember / membStartWork) did not close
// the screen, and (c) verifyOtp never answered. The app changed between neither run and the passing ones, so the cause is
// one of those timing-dependent paths. Root cause is NOT yet proven: this records the verify outcome so the next failure
// names it (ticket AC2). Nothing here retries, waits longer or relaxes the check.
import { expect } from "@playwright/test";

/** Wrap CascadeAuth.verifyEmailCode in the page so every call's outcome (ok / error text / time) is recorded. */
export async function recordVerify(page){
  await page.evaluate(() => {
    const a = window.CascadeAuth;
    if(!a || typeof a.verifyEmailCode !== "function" || a.__verifyRecorded) return;
    a.__verifyRecorded = true;
    window.__verifyCalls = [];
    const orig = a.verifyEmailCode.bind(a);
    a.verifyEmailCode = async (email, code) => {
      const rec = { at: new Date().toISOString(), codeLen: String(code || "").length, done: false };
      window.__verifyCalls.push(rec);
      try{
        const r = await orig(email, code);
        rec.done = true; rec.ok = !!(r && r.ok); rec.error = (r && r.error) || "";
        return r;
      }catch(e){ rec.done = true; rec.ok = false; rec.error = `threw: ${(e && e.message) || e}`; throw e; }
    };
  });
}

/** A one-line account of what happened to the verify call and the screen, for a failure message. */
export async function verifyOutcome(page, codeSource){
  const d = await page.evaluate(() => ({
    calls: window.__verifyCalls || null,
    status: window.CascadeAuth && window.CascadeAuth.status,
    membOpen: !!document.querySelector("#membScreen.open"),
    codeErr: ((document.querySelector("#membCodeErr") || {}).textContent || "").trim().slice(0, 200),
    cta: ((document.querySelector(".membcta") || {}).textContent || "").trim().slice(0, 60),
  })).catch(e => ({ unreadable: String(e).slice(0, 100) }));
  let verify;
  if(!d.calls) verify = "verify not recorded";
  else if(!d.calls.length) verify = "verifyEmailCode was never called (the button press did not submit the code)";
  else verify = d.calls.map(c => !c.done ? `call at ${c.at} had no answer yet` : c.ok ? `call at ${c.at} OK` : `call at ${c.at} REJECTED: ${c.error}`).join("; ");
  return `verify: ${verify}; code from ${codeSource}; auth status=${d.status}; membership screen open=${d.membOpen}; cta="${d.cta}"; code error shown="${d.codeErr}"`;
}

/** The "code entered, app did not open" check, with the verify outcome in its message. */
export async function expectMembershipClosed(page, codeSource){
  try{
    await expect(page.locator("#membScreen.open")).toBeHidden({ timeout: 60_000 });
  }catch(e){
    throw new Error(`SIGNUP: the code was entered but the app did not open (${await verifyOutcome(page, codeSource)})`);
  }
}
