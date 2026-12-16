#!/usr/bin/env python3
"""ci/jira_common.py — shared Jira REST helpers for the CD pipeline's CI scripts.

Used by ci/close_shipped.py (promote.yml, on main) and ci/mark_on_staging.py
(qa.yml, on staging), so the auth/request plumbing and the transition-by-target-
status-name lookup live in exactly one place.

Stdlib only (urllib) — matches the repo convention; no pip install in CI.
"""
import base64, json, os, re, subprocess, urllib.request, urllib.error

BASE = os.environ["JIRA_BASE_URL"].rstrip("/")
EMAIL = os.environ["JIRA_EMAIL"]
TOKEN = os.environ["JIRA_API_TOKEN"]

AUTH = base64.b64encode(f"{EMAIL}:{TOKEN}".encode()).decode()
HDRS = {"Authorization": f"Basic {AUTH}", "Content-Type": "application/json"}

# A push/merge with no prior commit to diff against (new branch, first-ever push)
# reports this as its "before" SHA — there is no range, just the tip commit.
ZERO_SHA = "0" * 40


def api(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{BASE}{path}", data=data, headers=HDRS, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")


# CAS-2236: only the key(s) a commit is FOR count — the run of keys at the very start of the
# first line (before the first colon; one commit may list several, e.g. "CAS-1, CAS-2: ...").
# A key mentioned later ("CAS-2225: ... CAS-1945 pointer dropped") is a reference, not work.
_LEAD_KEYS = re.compile(r"^\s*(CAS-\d+(?:\s*(?:,|&|/|\+|and)\s*CAS-\d+)*)\b")


def commit_keys(subject):
    """CAS-NN keys a commit subject is for (leading keys only)."""
    m = _LEAD_KEYS.match(subject)
    return re.findall(r"CAS-\d+", m.group(1)) if m else []


def shipped_keys(range_from, range_to="HEAD"):
    """CAS-NN keys the commits in range_from..range_to are for (see commit_keys)."""
    if range_from in ("", ZERO_SHA):
        out = subprocess.check_output(["git", "log", "--format=%s", "-1", range_to], text=True)
    else:
        out = subprocess.check_output(
            ["git", "log", "--format=%s", f"{range_from}..{range_to}"], text=True)
    keys = {k for line in out.splitlines() for k in commit_keys(line)}
    return sorted(keys, key=lambda k: int(k.split("-")[1]))


def is_done(key):
    """True if the ticket is already Done (CAS-2236: such tickets are never moved backwards)."""
    st, body = api("GET", f"/rest/api/3/issue/{key}?fields=status")
    if st != 200 or not isinstance(body, dict):
        return False
    return body["fields"]["status"]["name"].lower() == "done"


def skip_done(keys):
    """Drop tickets already Done, logging each; returns the keys still to process."""
    keep = []
    for k in keys:
        if is_done(k):
            print(f"  {k}: already Done; left alone")
        else:
            keep.append(k)
    return keep


def transition_by_name(key, status_name):
    """Move `key` to the transition whose target status matches status_name (never a hardcoded id)."""
    st, body = api("GET", f"/rest/api/3/issue/{key}/transitions")
    if st != 200:
        print(f"  {key}: cannot read transitions -> HTTP {st}")
        return False
    tid = next((t["id"] for t in body["transitions"]
                if t["to"]["name"].lower() == status_name.lower()), None)
    if not tid:
        print(f"  {key}: no transition to {status_name} from its current status; left as-is")
        return False
    st, _ = api("POST", f"/rest/api/3/issue/{key}/transitions", {"transition": {"id": tid}})
    ok = st == 204
    print(f"  {key}: {status_name}" if ok else f"  {key}: transition -> HTTP {st}")
    return ok
