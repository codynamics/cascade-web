"""CAS-2308: fail when staging's scheduled alerts have stopped.

Two checks, run by the nightly (read-only):
  1. the scheduled `find` phase of alerts-staging.yml succeeded within the last 26 hours;
  2. at least one notifications row for an account with in-app alerts on was found by a scheduled run
     (a row stamped found_at inside the last 7 days) - not one a test wrote by hand.
Env: GITHUB_TOKEN, GITHUB_REPOSITORY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request

WORKFLOW = "alerts-staging.yml"
FIND_STEP_PREFIX = "Run monitor phase find"
MAX_FIND_AGE = dt.timedelta(hours=26)
MAX_ROW_AGE = dt.timedelta(days=7)


def _parse(ts: str) -> dt.datetime:
    return dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))


def find_phase_ok(runs: list, jobs_for, now: dt.datetime) -> tuple[bool, str]:
    """`runs` = workflow runs (newest first); `jobs_for(run_id)` = that run's jobs. Scheduled runs only."""
    for run in runs:
        if run.get("event") != "schedule" or run.get("conclusion") != "success":
            continue
        if now - _parse(run["created_at"]) > MAX_FIND_AGE:
            break
        for job in jobs_for(run["id"]):
            for step in job.get("steps", []):
                if step.get("name", "").startswith(FIND_STEP_PREFIX) and step.get("conclusion") == "success":
                    return True, f"scheduled find ran at {run['created_at']} (run {run['id']})"
    return False, f"no successful scheduled find phase in the last 26 hours ({WORKFLOW} disabled, failing or not run)"


def scheduled_rows_ok(in_app_users: set, rows: list, now: dt.datetime) -> tuple[bool, str]:
    n = sum(1 for r in rows if r.get("user_id") in in_app_users and now - _parse(r["found_at"]) <= MAX_ROW_AGE)
    if n:
        return True, f"{n} notifications row(s) for alerts-on accounts found in the last 7 days"
    return False, "no notifications row for an alerts-on staging account was written in the last 7 days"


ALLOWLIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "staging_silenced_allowlist.json")


def load_allowlist(path: str = ALLOWLIST) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f).get("accounts", {})


def silenced_ok(prefs: list, allowed: dict) -> tuple[bool, str]:
    """CAS-2316: no lee+ staging account may have both in-app and email alerts off unless listed (with a reason)."""
    bad = sorted((p.get("email_address") or p.get("user_id") or "?") for p in prefs
                 if (p.get("email_address") or "").lower().startswith("lee+")
                 and p.get("in_app") is False and p.get("email_on") is False
                 and (p.get("email_address") or "").lower() not in {a.lower() for a in allowed})
    if bad:
        return False, "lee+ staging account(s) silenced (in_app and email off), not on the allowlist: " + ", ".join(bad)
    return True, "no unlisted lee+ staging account has both alert channels off"


def _get(url: str, headers: dict):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
        return json.load(r)


def missing_twin_line(fn: str) -> str:
    return f"{fn}: not on the default branch yet \u2014 it has never run on staging; it starts after the next release"


def workflow_runs(get, url: str, fn: str):
    """Runs for a workflow, or None when the workflows API 404s (file not on the default branch). Other errors raise."""
    try:
        return get(url).get("workflow_runs", [])
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def main() -> int:
    now = dt.datetime.now(dt.timezone.utc)
    repo, gh = os.environ["GITHUB_REPOSITORY"], {"Authorization": "Bearer " + os.environ["GITHUB_TOKEN"],
                                                  "Accept": "application/vnd.github+json"}
    api = f"https://api.github.com/repos/{repo}/actions"
    runs = workflow_runs(lambda u: _get(u, gh), f"{api}/workflows/{WORKFLOW}/runs?per_page=30", WORKFLOW)
    if runs is None:
        ok1, why1 = False, missing_twin_line(WORKFLOW)
    else:
        ok1, why1 = find_phase_ok(runs, lambda i: _get(f"{api}/runs/{i}/jobs", gh).get("jobs", []), now)
    base, key = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1", os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    sb = {"apikey": key, "Authorization": "Bearer " + key}
    since = (now - MAX_ROW_AGE).strftime("%Y-%m-%dT%H:%M:%SZ")
    users = {r["user_id"] for r in _get(f"{base}/notify_prefs?in_app=eq.true&select=user_id", sb)}
    rows = _get(f"{base}/notifications?found_at=gte.{since}&select=user_id,found_at&limit=1000", sb)
    ok2, why2 = scheduled_rows_ok(users, rows, now)
    prefs = _get(f"{base}/notify_prefs?in_app=eq.false&email_on=eq.false&select=user_id,email_address,in_app,email_on", sb)
    ok3, why3 = silenced_ok(prefs, load_allowlist())
    for ok, why in ((ok1, why1), (ok2, why2), (ok3, why3)):
        print(("PASS " if ok else "FAIL ") + why)
    return 0 if ok1 and ok2 and ok3 else 1


if __name__ == "__main__":
    sys.exit(main())
