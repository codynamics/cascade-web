// CAS-2228: the dry-run lister matches exactly lee+qaloop-* and lee+qa-hand-*, never the protected accounts, leaves the
// lee+cascadeqa-r* sweep alone, and refuses production.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isListedAccount, staleAccounts, assertStaging, formatReport, PRODUCTION_REF, STAGING_REF } from "../e2e-deployed/stale-accounts.mjs";

const D = 86400000;

test("the two listed patterns match", () => {
  assert.equal(isListedAccount("lee+qaloop-123@codynamics.com.au"), true);
  assert.equal(isListedAccount("lee+QA-Hand-x@codynamics.com.au"), true);
});

test("the never-list accounts are not matched", () => {
  for(const e of ["lee+smain@codynamics.com.au", "lee+c1@codynamics.com.au", "lee+c30@codynamics.com.au", "lee+s2@codynamics.com.au",
    "lee+qa-a@codynamics.com.au", "lee+qa-b@codynamics.com.au", "lee+qa-c@codynamics.com.au", "lee+qa-d@codynamics.com.au",
    "lee+qa-fd-1@codynamics.com.au", "lee+qaloop@codynamics.com.au", "lee+qa-hand@codynamics.com.au", "someone+qaloop-1@x.com", "", null])
    assert.equal(isListedAccount(e), false, String(e));
});

test("lee+cascadeqa-r* is not listed here, and the smoke sweep still owns it", () => {
  assert.equal(isListedAccount("lee+cascadeqa-r123@codynamics.com.au"), false);
  const src = readFileSync(new URL("../e2e-deployed/deployed-smoke.spec.mjs", import.meta.url), "utf8");
  assert.match(src, /const STALE_QA_RE = \/\^lee\\\+cascadeqa-r\\d\+\/i;/);
  assert.match(src, /now - Date\.parse\(u\.created_at \|\| 0\) > 24 \* 3600 \* 1000/);
  assert.doesNotMatch(src, /qaloop|qa-hand/);
});

test("only accounts older than 7 days are listed, oldest first", () => {
  const now = Date.parse("2026-12-17T00:00:00Z");
  const users = [
    { id: "1", email: "lee+qaloop-a@x.com", created_at: new Date(now - 3 * D).toISOString() },
    { id: "2", email: "lee+qaloop-b@x.com", created_at: new Date(now - 8 * D).toISOString() },
    { id: "3", email: "lee+qa-hand-c@x.com", created_at: new Date(now - 30 * D).toISOString() },
    { id: "4", email: "lee+smain@x.com", created_at: new Date(now - 90 * D).toISOString() },
  ];
  assert.deepEqual(staleAccounts(users, now).map(u => u.id), ["3", "2"]);
});

test("production is refused; staging passes", () => {
  assert.throws(() => assertStaging("staging", `https://${PRODUCTION_REF}.supabase.co`), /PRODUCTION/);
  assert.throws(() => assertStaging("production", `https://${STAGING_REF}.supabase.co`), /staging only/);
  assert.throws(() => assertStaging("staging", ""), /not the staging/);
  assert.doesNotThrow(() => assertStaging("staging", `https://${STAGING_REF}.supabase.co`));
});

test("the report prints the list and the total", () => {
  const out = formatReport([{ email: "lee+qaloop-a@x.com", ageDays: 9.4, rows: 5 }, { email: "lee+qa-hand-b@x.com", ageDays: 12, rows: 7 }]);
  assert.match(out, /lee\+qaloop-a@x\.com\tage 9d\t5 row/);
  assert.match(out, /TOTAL: 2 account\(s\), 12 row\(s\) \(dry run, nothing deleted\)/);
});
