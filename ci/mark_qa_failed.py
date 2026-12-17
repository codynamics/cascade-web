#!/usr/bin/env python3
"""ci/mark_qa_failed.py — called by qa.yml's on-failure job when any QA job goes red on staging.

CAS-482: the symmetric failure path to mark_on_staging.py's success path. Today a red run left
its ticket sitting in QA Running indefinitely with nothing distinguishing "still running" from
"red and abandoned" (CAS-475/476/477/478/479/480 all did this on 2026-08-12/13). For every
CAS-NN key in the commits that triggered this run: post a Jira comment naming the failed job(s),
the first failing line captured from that job's log (see qa.yml's per-job "Capture failure
detail" steps), and a link to the run; then move the ticket back to Ready for Dev and re-add
needs-cc-web, stripping on-staging so the label state stays the exact inverse of the success
path's needs-cc-web -> on-staging swap.

Comments post via the v2 comment endpoint (plain/wiki-markup body) rather than v3, which requires
Atlassian Document Format for the body — v2 is still fully supported on Jira Cloud and avoids
building an ADF document for a one-line status report.

Stdlib only (urllib) — matches the repo convention; no pip install in CI.
Fails soft per ticket (logs and continues) so one odd ticket can't fail the whole run, but exits
non-zero if nothing could be processed at all.
"""
import os, sys
from jira_common import api, shipped_keys, skip_done, status_of, transition_by_name, failing_test_owners

RANGE_FROM = os.environ["RANGE_FROM"]
RANGE_TO = os.environ.get("RANGE_TO", "HEAD")
RUN_URL = os.environ["RUN_URL"]
FAILED_JOBS = os.environ.get("FAILED_JOBS") or "(unknown)"
FAILURE_DETAIL = os.environ.get("FAILURE_DETAIL") or "(no failure detail captured)"
BY_JOB = os.environ.get("FAILURE_BY_JOB") or ""  # CAS-2242: "job=>detail@@job=>detail"


def report(key, extra="", owner_test=None):
    if owner_test:
        # CAS-2242: this ticket was not in the push, but it owns a failing test
        intro = ("*QA failed* on staging: a test that belongs to this ticket is failing, in a run "
                 "triggered by another ticket's push.\n\n"
                 f"* Failing test: {{{{{owner_test}}}}}\n")
    else:
        intro = "*QA failed* on staging for this ticket's push.\n\n"
    body = (
        intro +
        f"* Failed job(s): {FAILED_JOBS}\n"
        "* First failing line: {{" + FAILURE_DETAIL + "}}\n"
        f"* Run: {RUN_URL}\n\n" + extra +
        "Requeued to Ready for Dev with needs-cc-web. Per CC_AUTONOMY.md's diagnose-before-retry "
        "step: before touching code, confirm this ticket's own diff actually caused the failure "
        "(and check whether an existing ticket already tracks the real cause) rather than re-pushing blind."
    )
    st, _ = api("POST", f"/rest/api/2/issue/{key}/comment", {"body": body})
    if st not in (200, 201):
        print(f"  {key}: comment -> HTTP {st}")

    st, _ = api("PUT", f"/rest/api/3/issue/{key}",
                {"update": {"labels": [{"add": "needs-cc-web"}, {"remove": "on-staging"}]}})
    if st not in (200, 204):
        print(f"  {key}: label update -> HTTP {st}")

    return transition_by_name(key, "Ready for Dev")


def failed_job_names():
    """Job names in FAILED_JOBS ("e2e, lint (timed out)"); [] when unknown."""
    names = [n.replace("(timed out)", "").strip() for n in FAILED_JOBS.split(",")]
    return [n for n in names if n and not n.startswith("(")]


def attribute(pushed):
    """CAS-2242: (other_owners {key: test line}, explained) from the per-job failure detail.

    other_owners: tickets outside the push that own a failing test. explained: True only when
    every failed job names at least one ticket and none of those is a pushed ticket."""
    by_job = failing_test_owners(BY_JOB)
    other = {}
    for job, keys in by_job.items():
        for k in keys:
            if k not in pushed and k not in other:
                other[k] = job
    jobs = failed_job_names()
    explained = bool(jobs) and all(
        by_job.get(j) and not any(k in pushed for k in by_job[j]) for j in jobs)
    return other, explained


def main():
    raw = shipped_keys(RANGE_FROM, RANGE_TO)
    pushed = set(raw)
    other, explained = attribute(pushed)
    if not raw and not other:
        print("No CAS-NN keys in the pushed range; nothing to mark failed.")
        return
    keys = skip_done(raw)

    # Tickets outside the push that own a failing test: only a QA Running one is requeued.
    notes, ok_other, moved = [], 0, 0
    for k, job in other.items():
        status = status_of(k)
        if status == "qa running":
            moved += 1
            ok_other += report(k, owner_test=f"{k} test in the {job} job")
            notes.append(f"* {k} owns the failing test ({job}); it was in QA Running, so it was sent back to Ready for Dev.\n")
        else:
            shown = status or "status unreadable"
            print(f"  {k}: owns a failing test but is {shown}; not moved")
            notes.append(f"* {k} owns the failing test ({job}); it is {shown}, so it was not moved.\n")
    extra = ""
    if notes:
        extra = "Failing test owner(s):\n" + "".join(notes)
        if explained:
            extra += ("Every failing job is explained by other tickets' tests, so this failure is "
                      "not from this ticket's own diff.\n")
        extra += "\n"

    if not keys:
        print("Every ticket in the range is already Done (or none pushed); nothing more to mark failed.")
        if moved and ok_other == 0:
            sys.exit(1)
        return
    print(f"Reporting failure + requeuing {len(keys)} ticket(s): {', '.join(keys)}")
    ok = sum(report(k, extra) for k in keys)
    print(f"Done: {ok}/{len(keys)} transitioned.")
    if ok == 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
