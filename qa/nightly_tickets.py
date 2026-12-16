"""CAS-1557: collect the nightly staging run's failures and raise one Jira ticket per failing suite/journey (CAS-1873: accounts/steps are cases inside it; an open ticket gets a comment).

Each nightly-qa.yml suite job uploads its console log as `<suite>.log` into one directory. This module reads
those logs, builds one list of failing items (suite, test name, error first line), and for each item with no open
`Nightly QA: <suite> - <name>` ticket creates a Bug (labels needs-cc-web, Prod-QA) and moves it to Ready for Dev.
No JIRA_EMAIL / JIRA_API_TOKEN: it creates nothing and says so. Nothing failing: it says so and does nothing else.

    python -m qa.nightly_tickets --logs DIR [--run-url URL] [--commit SHA] [--failed SUITE,SUITE]
"""
import argparse
import base64
import json
import os
import re
import subprocess
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path

SITE = "https://codynamics.atlassian.net"
PROJECT = "CAS"
PREFIX = "Nightly QA:"
LABELS = ["needs-cc-web", "Prod-QA"]
TARGET_STATUS = "Ready for Dev"
# CAS-2199: a matching ticket in one of these is still being worked, so a repeat failure is only commented on it.
# Any other not-Done status (On Staging, In PDN, ...) means the fix shipped and did not hold: raise a new ticket.
ACTIVE_STATUSES = {"backlog", "shaping", "ready for dev", "developing", "qa running"}
GUIDANCE = ("Decide whether the test or the app is wrong. Fix the test if the app is right; otherwise fix the app. "
            "Add needs-lee only if the expected behaviour itself is in question.")

# agents / journeys / first-days print `FAIL <id> - <msg>` or `FAIL journey=... step=...`; a setup problem is
# `SETUP FAIL ...`. Playwright's failure summary prints `  1) [webkit] > file:12:5 > title ------`.
_LINE_FAIL = re.compile(r"^(?P<setup>SETUP )?FAIL[ :]\s*(?P<rest>.+)$")
_PW_FAIL = re.compile(r"^\s*\d+\)\s+(?:\[[^\]]+\]\s+›\s+)?(?P<name>.+?)\s*─*\s*$")
_ERR = re.compile(r"^\s*(?:Error|AssertionError|TimeoutError|expect\(|Test timeout)[^\n]*")


@dataclass(frozen=True)
class Failure:
    suite: str
    name: str
    error: str
    first_failing_commit: str = "unknown"
    cases: tuple = ()   # CAS-1873: the individual accounts/steps/days folded into this one cause-level item

    @property
    def summary(self):
        return f"{PREFIX} {self.suite} — {self.name}"[:250]


def _one_line(s, n=300):
    return " ".join(str(s).split())[:n]


# CAS-1873: a journey/first-days line names one account (and step/day) per FAIL; those are cases of one failing
# journey, not separate failures, so they are stripped to get the group name.
_CASE_TOKEN = re.compile(r"\s+(?:account|step|day)=\S+(?:\s+\([^)]*\))?")


def group_name(name):
    g = _one_line(_CASE_TOKEN.sub("", name), 150)
    return g or name


def group_failures(items):
    """One Failure per (suite, group name); the folded-in names and errors are kept in `cases`. Nothing is dropped."""
    groups = {}
    for f in items:
        g = group_name(f.name)
        key = (f.suite, g)
        case = f"{f.name} — {f.error}"
        if key not in groups:
            groups[key] = [Failure(f.suite, g, f.error, f.first_failing_commit), []]
        if case not in groups[key][1]:
            groups[key][1].append(case)
    return [Failure(g.suite, g.name, g.error, g.first_failing_commit, tuple(cs)) for g, cs in groups.values()]


def parse_log(suite, text):
    """Failing items in one suite's console log, de-duplicated by name, in order."""
    lines = text.splitlines()
    out, seen = [], set()

    def add(name, error):
        name = _one_line(name, 150)
        if name and name not in seen:
            seen.add(name)
            out.append(Failure(suite, name, _one_line(error) or "(no error line)"))

    for i, line in enumerate(lines):
        m = _LINE_FAIL.match(line.strip())
        if m:
            rest = m.group("rest")
            name, _, err = rest.partition(" - ")
            if m.group("setup"):
                name = "SETUP FAIL " + name
            add(name, err or rest)
            continue
        m = _PW_FAIL.match(line)
        if m and "›" in line:
            err = ""
            for nxt in lines[i + 1:i + 25]:
                em = _ERR.match(nxt)
                if em:
                    err = em.group(0)
                    break
            add(m.group("name"), err)
    return out


def collect(log_dir, failed_suites=()):
    """One list across every `<suite>.log`. A suite that failed but yielded no parsed item gets one whole-suite item."""
    items = []
    log_dir = Path(log_dir)
    logs = sorted(log_dir.glob("*.log")) if log_dir.is_dir() else []
    for p in logs:
        text = p.read_text(encoding="utf-8", errors="replace")
        found = parse_log(p.stem, text)
        if not found and p.stem in failed_suites:
            tail = [ln for ln in text.splitlines() if ln.strip()][-1:] or ["(empty log)"]
            found = [Failure(p.stem, "suite failed", _one_line(tail[0]))]
        items += found
    items = group_failures(items)
    have = {p.stem for p in logs}
    for s in failed_suites:
        if s not in have:
            items.append(Failure(s, "suite failed", "no log was uploaded"))
    return items


class Jira:
    """Thin Jira REST client; `request(method, path, body) -> dict` is injectable so tests use a fake."""

    def __init__(self, request):
        self.request = request

    def open_issues(self):
        """{summary: [(key, status name), ...]} of every not-Done Nightly QA ticket, newest first."""
        jql = f'project = {PROJECT} AND statusCategory != Done AND summary ~ "Nightly QA" ORDER BY created DESC'
        res = self.request("POST", "/rest/api/3/search/jql",
                           {"jql": jql, "fields": ["summary", "status"], "maxResults": 100})
        out = {}
        for i in res.get("issues", []):
            st = (i["fields"].get("status") or {}).get("name", "")
            out.setdefault(i["fields"]["summary"], []).append((i["key"], st))
        return out

    def link(self, new_key, old_key):
        self.request("POST", "/rest/api/3/issueLink", {
            "type": {"name": "Relates"}, "inwardIssue": {"key": old_key}, "outwardIssue": {"key": new_key}})

    def comment(self, key, failure, run_url, commit):
        """CAS-1873: add this run's cases to the ticket already open for the same suite/journey."""
        desc = [f"Seen again: {run_url or '(no run link)'} at commit {commit or 'unknown'}",
                f"Error: {failure.error}"] + [f"Case: {c}" for c in (failure.cases or (failure.name,))]
        body = {"body": {"type": "doc", "version": 1, "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": t}]} for t in desc]}}
        self.request("POST", f"/rest/api/3/issue/{key}/comment", body)

    def create(self, failure, run_url, commit, previous=None):
        desc = ([f"Seen again after its fix shipped: {previous} did not hold. Linked as related; {previous} is not reopened."]
                if previous else []) + [
            f"Suite: {failure.suite}", f"Test: {failure.name}", f"Error: {failure.error}",
            f"Run: {run_url or '(no run link)'}", f"Seen at commit: {commit or 'unknown'}",
            f"First failing commit: {failure.first_failing_commit}",
        ] + [f"Case: {c}" for c in failure.cases] + [GUIDANCE]
        body = {"fields": {
            "project": {"key": PROJECT}, "issuetype": {"name": "Bug"}, "summary": failure.summary, "labels": LABELS,
            "description": {"type": "doc", "version": 1, "content": [
                {"type": "paragraph", "content": [{"type": "text", "text": t}]} for t in desc]},
        }}
        key = self.request("POST", "/rest/api/3/issue", body)["key"]
        if previous:
            self.link(key, previous)
        trs = self.request("GET", f"/rest/api/3/issue/{key}/transitions", None).get("transitions", [])
        tid = next((t["id"] for t in trs if t["name"].lower() == TARGET_STATUS.lower()
                    or t.get("to", {}).get("name", "").lower() == TARGET_STATUS.lower()), None)
        if tid:
            self.request("POST", f"/rest/api/3/issue/{key}/transitions", {"transition": {"id": tid}})
        return key, bool(tid)


def fix_in_commit(key, commit, run=None):
    """CAS-2199: True/False if ticket `key`'s fix commit (a `CAS-n:` commit message) is / is not an ancestor of `commit`;
    None when that cannot be determined (no commit given, no such commit, shallow clone, git missing)."""
    if not commit:
        return None
    run = run or (lambda *a: subprocess.run(["git", *a], capture_output=True, text=True, timeout=60))
    try:
        r = run("log", "--format=%H", "-n", "1", "-E", f"--grep=^{key}[: ]", commit)
        if r.returncode != 0 or not r.stdout.strip():
            return None
        r = run("merge-base", "--is-ancestor", r.stdout.split()[0], commit)
        return {0: True, 1: False}.get(r.returncode)
    except Exception:
        return None


def raise_tickets(failures, jira, run_url="", commit="", fix_check=None):
    """Returns (summary_lines, created_keys). `jira` None = secrets missing: create nothing.
    An in-progress ticket with the same summary is commented on. If every match is On Staging or later (its fix
    shipped) a new linked Bug is raised, unless that old ticket's fix commit is known to be missing from `commit`."""
    if not failures:
        return ["Nightly QA: everything passed."], []
    lines = [f"Nightly QA: {len(failures)} failing item(s)."] + \
            [f"- {f.suite}: {f.name} — {f.error}" for f in failures]
    if jira is None:
        return lines + ["JIRA_EMAIL / JIRA_API_TOKEN missing: ticket creation skipped."], []
    fix_check = fix_check or fix_in_commit
    existing = {k: list(v) for k, v in jira.open_issues().items()}
    created = []
    for f in failures:
        matches = existing.get(f.summary, [])
        active = next((k for k, st in matches if st.strip().lower() in ACTIVE_STATUSES), None)
        if active:
            jira.comment(active, f, run_url, commit)
            lines.append(f"Already open as {active}, commented with {len(f.cases) or 1} case(s): {f.summary}")
            continue
        previous = matches[0][0] if matches else None
        if previous and fix_check(previous, commit) is False:
            jira.comment(previous, f, run_url, commit)
            lines.append(f"{previous} fix is not in commit {commit}, commented instead of raising: {f.summary}")
            continue
        key, moved = jira.create(f, run_url, commit, previous) if previous else jira.create(f, run_url, commit)
        existing.setdefault(f.summary, []).insert(0, (key, TARGET_STATUS))
        created.append(key)
        lines.append(f"Created {key}" + (f" (fix for {previous} did not hold)" if previous else "") +
                     f": {f.summary}" + ("" if moved else f" (could not move to {TARGET_STATUS})"))
    return lines, created


def http_request(email, token, site=SITE):
    auth = base64.b64encode(f"{email}:{token}".encode()).decode()

    def request(method, path, body):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(site + path, method=method, data=data,
                                     headers={"Authorization": f"Basic {auth}", "Content-Type": "application/json",
                                              "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
        return json.loads(raw) if raw else {}
    return request


def main(argv=None, env=None, jira_factory=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--logs", required=True)
    ap.add_argument("--run-url", default="")
    ap.add_argument("--commit", default="")
    ap.add_argument("--failed", default="", help="comma-separated suites whose job failed")
    a = ap.parse_args(argv)
    env = os.environ if env is None else env
    failures = collect(a.logs, [s for s in a.failed.split(",") if s])
    email, token = env.get("JIRA_EMAIL", ""), env.get("JIRA_API_TOKEN", "")
    jira = None
    if failures and email and token:
        jira = (jira_factory or (lambda: Jira(http_request(email, token))))()
    lines, _ = raise_tickets(failures, jira, a.run_url, a.commit)
    print("\n".join(lines))
    summary = env.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
