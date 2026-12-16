"""CAS-2186: decide whether a push needs the real-site check (deployed-smoke.yml).

The real-site check asks for real sign-in codes, and the email allowance is shared and limited. A push that cannot change
what the deployed site does (only tests outside tests/e2e-deployed/, qa/, docs/, state/health.json, or a build stamp)
does not need it. Anything not named here runs it: if unsure about a path, run the check.

    python ci/smoke_gate.py <before-sha> <after-sha>     # prints run=true|false and why; exit 0 always

In CI the output line `run=...` is appended to $GITHUB_OUTPUT by the workflow.
"""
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


def decide(before, after):
    """Any doubt (unknown base, git error) runs the check."""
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
    run, why = decide(before, after)
    print(f"run={'true' if run else 'false'}")
    print(f"reason={why}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
