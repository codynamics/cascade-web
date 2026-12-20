"""CAS-2309: fail when a production scheduled job has no staging twin run in the last 26 hours.

Reads .github/workflows/*.yml. A production job is any workflow with a `schedule:` trigger, or named in the
deploy scheduler Worker's dispatch list, whose jobs run in the `production` environment. Its staging twin is
<name>-staging.yml. The twin must have a successful `schedule` run created within 26 hours (read via the
GitHub API), so a disabled or failing twin turns the nightly red.
Env: GITHUB_TOKEN, GITHUB_REPOSITORY.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request

import yaml

MAX_AGE = dt.timedelta(hours=26)
# Production workflows with no staging twin by design: they move production data or code, or ARE the staging gate.
EXEMPT = {"promote-data.yml": "promotes catalogue to main", "deploy-scheduler.yml": "deploys the production Worker",
          "nightly-qa.yml": "IS the staging gate; its env-parity job (CAS-2310) only reads production settings"}


def production_jobs(wf_dir: str) -> list[str]:
    names = []
    dispatched = set()
    worker = os.path.join(os.path.dirname(wf_dir), "..", "cloudflare", "scheduler", "src", "worker.mjs")
    if os.path.exists(worker):  # the deploy scheduler dispatches some workflows that have no cron of their own
        dispatched = set(re.findall(r"[\w-]+\.yml", open(worker, encoding="utf-8").read()))
    for fn in sorted(os.listdir(wf_dir)):
        if not fn.endswith(".yml") or fn.endswith("-staging.yml") or fn in EXEMPT:
            continue
        w = yaml.safe_load(open(os.path.join(wf_dir, fn), encoding="utf-8"))
        on = w.get(True, w.get("on")) or {}
        if not (isinstance(on, dict) and "schedule" in on) and fn not in dispatched:
            continue
        envs = {str(j.get("environment")) for j in (w.get("jobs") or {}).values() if isinstance(j, dict)}
        if "production" in envs:
            names.append(fn)
    return names


def twin(fn: str) -> str:
    return re.sub(r"\.yml$", "-staging.yml", fn)


def twin_ok(runs: list, now: dt.datetime) -> tuple[bool, str]:
    """`runs` = the twin's workflow runs, newest first."""
    for r in runs:
        if r.get("event") == "schedule" and r.get("conclusion") == "success":
            age = now - dt.datetime.fromisoformat(r["created_at"].replace("Z", "+00:00"))
            if age <= MAX_AGE:
                return True, f"scheduled run at {r['created_at']}"
            break
    return False, "no successful scheduled run in the last 26 hours (twin missing, disabled or failing)"


def missing_twin_line(fn: str) -> str:
    return f"{fn}: not on the default branch yet \u2014 it has never run on staging; it starts after the next release"


def main() -> int:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    wf_dir = os.path.join(root, ".github", "workflows")
    now = dt.datetime.now(dt.timezone.utc)
    repo = os.environ["GITHUB_REPOSITORY"]
    hdr = {"Authorization": "Bearer " + os.environ["GITHUB_TOKEN"], "Accept": "application/vnd.github+json"}
    bad = 0
    for fn in production_jobs(wf_dir):
        t = twin(fn)
        if not os.path.exists(os.path.join(wf_dir, t)):
            print(f"FAIL {fn}: no staging twin {t}")
            bad += 1
            continue
        url = f"https://api.github.com/repos/{repo}/actions/workflows/{t}/runs?per_page=30"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=hdr), timeout=30) as r:
                runs = json.load(r).get("workflow_runs", [])
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            print("FAIL " + missing_twin_line(t))
            bad += 1
            continue
        ok, why = twin_ok(runs, now)
        print(("PASS " if ok else "FAIL ") + f"{fn} -> {t}: {why}")
        bad += 0 if ok else 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
