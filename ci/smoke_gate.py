"""CAS-2186: decide whether a push needs the real-site check (deployed-smoke.yml).

The real-site check asks for real sign-in codes, and the email allowance is shared and limited. A push that cannot change
what the deployed site does (only tests outside tests/e2e-deployed/, qa/, docs/, state/health.json, or a build stamp)
does not need it. Anything not named here runs it: if unsure about a path, run the check.

    python ci/smoke_gate.py <before-sha> <after-sha>     # prints run=true|false and why; exit 0 always

CAS-2284: the push is compared with the last staging commit whose deployed-smoke job really ran the check to an end
(pass or fail), NOT with the commit just before it - that one's run may have been cancelled, replaced or skipped.
In CI the lookup uses the GitHub API (needs GH_TOKEN and GITHUB_REPOSITORY); any failure to look up runs the check.

In CI the output line `run=...` is appended to $GITHUB_OUTPUT by the workflow.
"""
import json
import os
import re
import subprocess
import sys

# Paths that cannot change what the deployed site does.
SKIP_PREFIXES = ("qa/", "docs/")
SKIP_FILES = {"state/health.json"}
# The build stamp is rewritten by every push; a change to these alone is not a change.
STAMP_FILES = {"build-info.js", "version.json"}
STAMP_LINE = re.compile(r"BUILD_INFO|builtAt")
# index.html is the built site: it counts, unless the only lines that differ are stamp lines.
INDEX = "index.html"


def path_is_ignorable(path):
    """True when a change to this path alone cannot change the deployed site."""
    p = path.replace("\\", "/")
    if p.startswith("./"):
        p = p[2:]
    if p in SKIP_FILES or p in STAMP_FILES:
        return True
    if any(p.startswith(x) for x in SKIP_PREFIXES):
        return True
    if p.startswith("tests/") and not p.startswith("tests/e2e-deployed/"):
        return True
    return False


def needs_smoke(changed, index_stamp_only=False):
    """-> (run, reason) for a push that changed these files."""
    changed = [c for c in changed if c]
    if not changed:
        return True, "no changed files listed - running the check"
    relevant = []
    for c in changed:
        if c == INDEX and index_stamp_only:
            continue
        if not path_is_ignorable(c):
            relevant.append(c)
    if relevant:
        return True, "site-affecting change: " + ", ".join(relevant[:5]) + (" ..." if len(relevant) > 5 else "")
    return False, "no site-affecting change (only tests outside tests/e2e-deployed/, qa/, docs/, health state or build stamp)"


def _git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def _index_stamp_only(before, after):
    def stripped(rev):
        return [ln for ln in _git("show", f"{rev}:{INDEX}").splitlines() if not STAMP_LINE.search(ln)]
    return stripped(before) == stripped(after)


CHECK_JOB = "deployed-smoke"
CHECK_STEP = "Real-user check on the deployed staging site"
ENDED = ("success", "failure")
MAX_RUNS = 30


def _gh_json(path):
    out = subprocess.run(["gh", "api", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def check_ran_to_an_end(jobs):
    """True when the deployed-smoke job's real-site step finished with pass or fail (not cancelled, skipped or never reached)."""
    for job in jobs:
        if job.get("name") != CHECK_JOB:
            continue
        for step in job.get("steps") or []:
            if step.get("name") == CHECK_STEP and step.get("conclusion") in ENDED:
                return True
    return False


def last_checked_commit(after, get_json=_gh_json, repo=None):
    """Newest earlier staging commit whose real-site check ran to an end, or None. Raises on any lookup trouble."""
    repo = repo or os.environ["GITHUB_REPOSITORY"]
    runs = get_json(f"repos/{repo}/actions/workflows/deployed-smoke.yml/runs?branch=staging&per_page={MAX_RUNS}")
    for run in runs.get("workflow_runs", []):
        sha = run.get("head_sha")
        if not sha or sha == after or run.get("status") != "completed":
            continue
        jobs = get_json(f"repos/{repo}/actions/runs/{run['id']}/jobs?per_page=100").get("jobs", [])
        if check_ran_to_an_end(jobs):
            return sha
    return None


def decide(before, after, lookup=None):
    """Any doubt (unknown base, lookup or git error) runs the check.

    With a lookup (CAS-2284) the base is the last commit whose check ran to an end; without one it is `before`."""
    if lookup is not None:
        try:
            base = lookup(after)
        except Exception as e:  # noqa: BLE001 - fail open: run the check
            return True, f"could not look up the last completed real-site check ({type(e).__name__}) - running the check"
        if not base:
            return True, "no earlier completed real-site check found - running the check"
        try:
            _git("merge-base", "--is-ancestor", base, after)
        except Exception:  # noqa: BLE001
            return True, f"last completed check {base[:7]} is not an ancestor of {after[:7]} - running the check"
        run, why = decide(base, after)
        return run, f"compared with {base[:7]}, the last commit whose real-site check ran to an end: {why}"
    if not before or set(before) == {"0"}:
        return True, "no earlier commit to compare with - running the check"
    try:
        changed = _git("diff", "--name-only", before, after).split("\n")
        stamp_only = INDEX in changed and _index_stamp_only(before, after)
    except Exception as e:  # noqa: BLE001 - fail open: run the check
        return True, f"could not compare {before[:7]}..{after[:7]} ({type(e).__name__}) - running the check"
    return needs_smoke(changed, stamp_only)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    before = argv[0] if argv else ""
    after = argv[1] if len(argv) > 1 else "HEAD"
    lookup = last_checked_commit if os.environ.get("GITHUB_ACTIONS") and os.environ.get("GH_TOKEN") else None
    if lookup is None and os.environ.get("GITHUB_ACTIONS"):
        run, why = True, "no token to look up earlier real-site checks - running the check"
    else:
        run, why = decide(before, after, lookup)
    print(f"run={'true' if run else 'false'}")
    print(f"reason={why}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
