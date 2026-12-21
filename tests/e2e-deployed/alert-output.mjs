// CAS-2320: did the SCHEDULED staging alerts (.github/workflows/alerts-staging.yml) leave output the real-site alert cases can see?
// Read-only: nothing here writes a notifications / alert_batches / email / push record.
//
// Three rules, decided in decideAlertOutput() so they can be unit tested without a browser or a database:
//   never run                          -> blocked (never pass; the smoke is not red because of it)
//   ran, output inside the window      -> pass
//   ran, no output inside the window   -> fail (the reason names a missing device when that is why a push was not stamped)
import { execFileSync } from "node:child_process";

export const WORKFLOW_PATH = ".github/workflows/alerts-staging.yml";
export const MAX_ROW_AGE_MS = 7 * 24 * 3600_000;   // the same 7 days as MAX_ROW_AGE in scripts/staging_alerts_check.py
export const BLOCKED_MARK = "BLOCKED:";

// kind -> the stamp a scheduled run leaves, and the monitor phase that writes it
export const KINDS = {
  inapp: { stamp: "found_at", phase: "find", what: "an in-app alert row (found_at)" },
  email: { stamp: "emailed_at", phase: "email", what: "an emailed alert row (emailed_at)" },
  push: { stamp: "pushed_at", phase: "push", what: "a pushed alert row (pushed_at)" },
};

/** True when the account is one a real person-side check may read: lee+ staging, not the simulator's lee+qa-*, never lee+c1. */
export function isCountedAccount(email) {
  const e = (email || "").toLowerCase();
  if (!/^lee\+[^@]+@codynamics\.com\.au$/.test(e)) return false;
  if (e.startsWith("lee+qa-")) return false;   // monitor/journey.py + firstdays.py accounts (qa/sim/accounts.py email_for): their catch-up action stamps the columns itself
  if (e.startsWith("lee+c1@")) return false;
  return true;
}

/**
 * rows: [{ user_id, found_at, emailed_at, pushed_at }]; emailByUser: { user_id: email }; prefs: { user_id: { in_app, email_on } }.
 * -> the rows for counted accounts whose own setting for this kind is on.
 */
export function eligibleRows(kind, rows, emailByUser, prefs) {
  return (rows || []).filter(r => {
    if (!isCountedAccount(emailByUser[r.user_id])) return false;
    const p = prefs[r.user_id] || {};
    return kind === "email" ? p.email_on === true : p.in_app !== false;
  });
}

/**
 * kind: inapp | email | push. input: { onMain, rows (eligible, see eligibleRows), devices (Set of user ids with a push token), now (ms) }.
 * onMain = alerts-staging.yml exists on main, i.e. the scheduled run can have started; null = could not be decided.
 * -> { state: "blocked" | "pass" | "fail", reason }.
 */
export function decideAlertOutput(kind, { onMain, rows = [], devices = new Set(), now = Date.now() } = {}) {
  const k = KINDS[kind];
  if (!k) throw new Error(`unknown alert kind: ${kind}`);
  if (onMain === null || onMain === undefined) {
    return { state: "blocked", reason: `${BLOCKED_MARK} cannot tell whether the scheduled staging alerts have run (main could not be read), so no output is expected yet` };
  }
  if (!onMain) {
    return { state: "blocked", reason: `${BLOCKED_MARK} the scheduled staging alerts have never run: ${WORKFLOW_PATH} is not on main yet (it starts after the next release), so no ${k.phase} output exists to observe` };
  }
  const fresh = rows.filter(r => r[k.stamp] && now - Date.parse(r[k.stamp]) <= MAX_ROW_AGE_MS);
  if (fresh.length) return { state: "pass", reason: `${fresh.length} row(s) stamped ${k.stamp} in the last 7 days by the scheduled ${k.phase} phase` };
  let why = `no ${k.what} for an alerts-on lee+ staging account in the last 7 days (scheduled ${k.phase} phase)`;
  if (kind === "push") {
    const alertable = rows.filter(r => r.found_at && now - Date.parse(r.found_at) <= MAX_ROW_AGE_MS);
    if (alertable.length && !alertable.some(r => devices.has(r.user_id))) {
      why += `; alert rows exist but none of their accounts has a registered device, and push_phase (monitor/phases.py) skips accounts with no device`;
    }
  }
  return { state: "fail", reason: why };
}

/** Does alerts-staging.yml exist on main? true | false | null (could not tell). Needs only the checkout's own credentials; no API token. */
export function workflowOnMain(run = execFileSync) {
  try {
    run("git", ["fetch", "--quiet", "--depth=1", "origin", "main"], { stdio: "pipe", timeout: 60_000 });
  } catch {
    return null;
  }
  try {
    run("git", ["cat-file", "-e", `FETCH_HEAD:${WORKFLOW_PATH}`], { stdio: "pipe", timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

/** Read-only evidence from the staging database with the service-role client the smoke already holds. */
export async function readEvidence(a, now = Date.now()) {
  const since = new Date(now - MAX_ROW_AGE_MS).toISOString();
  const [n, p, d] = await Promise.all([
    a.from("notifications").select("user_id,found_at,emailed_at,pushed_at").gte("found_at", since).limit(1000),
    a.from("notify_prefs").select("user_id,in_app,email_on"),
    a.from("push_tokens").select("user_id"),
  ]);
  for (const r of [n, p, d]) if (r.error) throw new Error(`alert evidence read failed: ${r.error.message}`);
  const emailByUser = {};
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await a.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`alert evidence read failed: listUsers: ${error.message}`);
    for (const u of data.users) emailByUser[u.id] = u.email;
    if (data.users.length < 200) break;
  }
  const prefs = Object.fromEntries((p.data || []).map(r => [r.user_id, r]));
  return { rows: n.data || [], emailByUser, prefs, devices: new Set((d.data || []).map(r => r.user_id)) };
}
