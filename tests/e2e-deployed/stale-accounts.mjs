// CAS-2228: DRY RUN ONLY. Lists leftover hand-run QA sign-up accounts on the STAGING database so they can be counted and
// reviewed. This file deletes nothing. The sweep of the real-site check's own lee+cascadeqa-r* accounts lives in
// deployed-smoke.spec.mjs and is not touched here. Kept free of Playwright so a unit test drives the same code.
//
// Run: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEPLOYED_ENV=staging node tests/e2e-deployed/stale-accounts.mjs

export const PRODUCTION_REF = "ypccfyatejejslzlfrbf";
export const STAGING_REF = "oenvezqluwqdwlzfhisc";
export const MIN_AGE_DAYS = 7;

// Exactly these two prefixes and nothing wider. Not matched (by construction): lee+smain, lee+c<n>, lee+s<n>,
// lee+qa-a..lee+qa-d, lee+qa-fd-*, and lee+cascadeqa-r* (the smoke's own sweep owns those).
const LISTED_RE = /^lee\+(?:qaloop-|qa-hand-)[^@]*@/i;

/** True only for lee+qaloop-* and lee+qa-hand-* addresses. */
export function isListedAccount(email){
  return LISTED_RE.test(String(email || ""));
}

/** Throws unless this is the staging database: refuses production, and refuses anything not positively staging. */
export function assertStaging(env, supabaseUrl){
  const url = String(supabaseUrl || "");
  if(url.includes(PRODUCTION_REF)) throw new Error("stale-accounts: refused, SUPABASE_URL is the PRODUCTION database");
  if(env !== "staging") throw new Error(`stale-accounts: refused, environment is "${env}", staging only`);
  if(!url.includes(STAGING_REF)) throw new Error("stale-accounts: refused, SUPABASE_URL is not the staging database");
}

/** Listed accounts older than minAgeDays, oldest first. Pure: no I/O. */
export function staleAccounts(users, now = Date.now(), minAgeDays = MIN_AGE_DAYS){
  const cutoff = minAgeDays * 24 * 3600 * 1000;
  return users
    .filter(u => isListedAccount(u.email))
    .map(u => ({ id: u.id, email: u.email, ageDays: (now - Date.parse(u.created_at || 0)) / 86400000 }))
    .filter(u => u.ageDays * 86400000 > cutoff)
    .sort((a, b) => b.ageDays - a.ageDays);
}

export function formatReport(rows){
  const lines = rows.map(r => `${r.email}\tage ${Math.floor(r.ageDays)}d\t${r.rows} row(s)`);
  const total = rows.reduce((s, r) => s + r.rows, 0);
  lines.push(`TOTAL: ${rows.length} account(s), ${total} row(s) (dry run, nothing deleted)`);
  return lines.join("\n");
}

const ROW_TABLES = ["agent_films", "user_films", "film_watch", "film_picks", "cascades", "notify_prefs", "user_prefs", "usage_events", "promo_redemptions", "memberships"];

async function countRows(a, userId){
  let n = 0;
  for(const t of ROW_TABLES){
    const { count, error } = await a.from(t).select("*", { count: "exact", head: true }).eq("user_id", userId);
    if(!error) n += count || 0; // a table without user_id is skipped, not an error: this is a count, not a check
  }
  return n;
}

export async function dryRun(env = process.env){
  assertStaging(env.DEPLOYED_ENV, env.SUPABASE_URL);
  if(!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("stale-accounts: SUPABASE_SERVICE_ROLE_KEY is needed");
  const { createClient } = await import("@supabase/supabase-js");
  const a = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const all = [];
  for(let p = 1; p <= 50; p++){
    const { data, error } = await a.auth.admin.listUsers({ page: p, perPage: 200 });
    if(error) throw new Error(`stale-accounts: listUsers failed: ${error.message}`);
    all.push(...data.users);
    if(data.users.length < 200) break;
  }
  const rows = staleAccounts(all);
  for(const r of rows) r.rows = await countRows(a, r.id);
  const report = formatReport(rows);
  console.log(report);
  return rows;
}

if(import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("stale-accounts.mjs")){
  dryRun().catch(e => { console.error(e.message); process.exit(1); });
}
