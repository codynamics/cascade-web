"""CAS-1588: write one qa_results row per QA area for a workflow run to the cascade-qa database.

    python ci/qa_report.py --workflow qa --job engine=success --job lint=failure ... [--env local] [--dry-run]

The connection string is the repository secret QA_DATABASE_URL. Reporting must never turn a check red:
a missing secret, a missing driver or any database error prints a warning and exits 0.

Roll-up (cases live in qa/cases/*.yaml, each names one or more `area:` ids from qa/areas.json):
  a case's outcome  = the combined outcome of the jobs that run it in this workflow (PROFILES below):
                      any failed -> Fail, all success -> Pass, otherwise -> Not run (or Blocked with --blocked)
  an area's result  = Fail if any case failed; Pass if every case passed; Partial if some passed and some did
                      not run; Not run / Blocked if none ran. Areas with no case in this run get no row.

CAS-1710: per-test outcomes. `--report FILE` (repeatable; Playwright JSON or JUnit XML, e.g. node --test's junit
reporter) is read, and a case's tests are the report entries whose file matches one of its file refs
(`tests/e2e/x.spec.mjs`, or `tests/e2e/x.spec.mjs::title text` to pick tests by title). A case fails if any of its
tests failed, passes if all passed, is Not run if none ran. Only a case with no identifiable test falls back to the
job outcome (detail "job-level"). `status: planned` cases (or `how: planned`) are not written: never run, never
reported as results. Every run also writes one qa_case_results row per case covered; --sync (qa.yml on staging)
also syncs qa_areas and qa_cases from the repo.
"""
import argparse
import json
import os
import sys
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "qa"))
from build_checklist import load_cases  # noqa: E402

AUTOMATED = {"unit", "browser", "agent-suite", "journey", "firstdays"}

# workflow -> where it sits in the ten testing points, and which jobs run which kind of case.
# `how` maps a case's `how:` to the jobs that exercise it; `cases` (optional) names cases outright.
PROFILES = {
    "qa": {"point": 2, "env": "local", "kind": "bench", "source": "qa.yml",
           "how": {"unit": ["engine", "lint", "data", "monitor", "scheduler"], "sql": ["data", "integrity"]},
           # a case's own refs say which job runs it; `how` is the fallback when no ref matches
           "refjobs": [("tests/js/", "engine"), ("tests/rls/", "engine"), ("tests/lint/", "lint"),
                       ("tests/test_", "data"), ("tests/run_data", "data"), ("scripts/test-integrity", "integrity"),
                       ("monitor/tests/", "monitor"), ("cloudflare/scheduler/", "scheduler")]},
    "e2e-full": {"point": 4, "env": "local", "kind": "bench", "source": "e2e-full.yml",
                 "how": {"browser": ["e2e-full"]}},
    "nightly-qa": {"point": 4, "env": "local", "kind": "bench", "source": "nightly-qa.yml",
                   "how": {"browser": ["e2e"], "agent-suite": ["agents"], "sql": ["integrity"],
                           "journey": ["simulate"], "firstdays": ["simulate"]}},
    "simulate": {"point": 5, "env": "local", "kind": "bench", "source": "simulate.yml",
                 "how": {"journey": ["simulate"], "firstdays": ["simulate"]}},
    "release-rehearsal": {"point": 5, "env": "local", "kind": "bench", "source": "release-rehearsal.yml",
                          "cases": {"REL-003": ["rehearse"]}},
    # CAS-1574: the real-user check on the deployed staging site (point 3, kind real, env staging).
    "deployed-smoke": {"point": 3, "env": "staging", "kind": "real", "source": "deployed-smoke.yml",
                       # CAS-1711: every real case (REAL-001 and the per-area REAL-0xx) is run by this one job
                       "how": {"browser": ["deployed-smoke"]}},
    "prod-check": {"point": 9, "env": "production", "kind": "production", "source": "prod-check.yml",
                   "cases": {"REL-005": ["prod-check"], "ADMIN-005": ["prod-check"], "ADMIN-008": ["prod-check"], "ADMIN-009": ["prod-check"]}},
}


def case_kind(case):
    """The kind of test a case is: an explicit `kind:`, else derived from part and how."""
    if case.get("kind"):
        return case["kind"]
    how = case.get("how")
    if case.get("part") == "PROD":
        return "production"
    if how in AUTOMATED or (how == "sql" and any(r.startswith(("tests/", "scripts/")) for r in case.get("refs") or [])):
        return "bench"
    if how in ("lee-phone", "device"):
        return "phone"
    if how == "claude":
        return "review"
    return None  # planned, or a manual SQL step


def job_state(status):
    s = (status or "").lower()
    return "pass" if s == "success" else "fail" if s == "failure" else "notrun"


def case_state(jobs, outcomes):
    states = [job_state(outcomes.get(j)) for j in jobs]
    if "fail" in states:
        return "fail"
    return "pass" if states and all(s == "pass" for s in states) else "notrun"


def case_status(case):
    """'planned' for a case declared before its test exists (`status: planned`, or the older `how: planned`)."""
    return "planned" if (case.get("status") or "").lower() == "planned" or case.get("how") == "planned" else "written"


def _norm(path):
    return (path or "").replace(chr(92), "/")


BLOCKED_PREFIX = "BLOCKED"


def skip_state(annotations):
    """CAS-2320: a skipped test whose skip reason starts BLOCKED is that test saying 'a prerequisite is missing', so it is
    reported `blocked:<reason>` (the case becomes Blocked with that reason) instead of plain `skip` (Not run)."""
    for a in annotations or []:
        d = (a.get("description") or "").strip()
        if a.get("type") == "skip" and d.upper().startswith(BLOCKED_PREFIX):
            return "blocked:" + d
    return "skip"


def parse_report(path):
    """-> [(file, title, state)] with state pass|fail|skip, from a Playwright JSON or a JUnit XML report."""
    out = []
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    if text.lstrip().startswith("{"):
        def walk(suite, trail):
            for sub in suite.get("suites") or []:
                walk(sub, trail + ([sub["title"]] if sub.get("title") and sub.get("title") != sub.get("file") else []))
            for spec in suite.get("specs") or []:
                states = []
                for t in spec.get("tests") or []:
                    st = t.get("status")
                    if st == "skipped":
                        states.append(skip_state(t.get("annotations")))
                        continue
                    states.append("fail" if st == "unexpected" else "pass")
                blocked = next((x for x in states if x.startswith("blocked")), None)
                state = "fail" if "fail" in states else blocked if blocked else "pass" if "pass" in states else "skip"
                out.append((_norm(spec.get("file") or suite.get("file")), " > ".join(trail + [spec.get("title", "")]), state))
        for top in json.loads(text).get("suites") or []:
            walk(top, [])
        return out
    for tc in ET.fromstring(text).iter("testcase"):
        kids = {c.tag for c in tc}
        state = "fail" if kids & {"failure", "error"} else "skip" if "skipped" in kids else "pass"
        out.append((_norm(tc.get("file") or tc.get("classname")), tc.get("name") or "", state))
    return out


def parse_log(path):
    """CAS-1905: -> [(file, title, state)] from a simulate/agents text log, so those jobs score per case too.
    `PASS|FAIL journey=<name> step=..` -> qa/journeys/<name>.json; `PASS|FAIL firstdays account=<k> day=..` ->
    qa/firstdays/<k>.json; `PASS|FAIL <check>` lines of the agent report (qa-agents-report.txt) -> run-agent-suite.mjs.
    SETUP FAIL lines count as a fail of that journey. Other lines (SKIP, TOTAL, timings) are ignored."""
    import re
    out = []
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            m = re.match(r"(?:SETUP )?(PASS|FAIL)\s+journey=(\S+?):?(?:\s|$)", line)
            if m:
                out.append((f"qa/journeys/{m.group(2)}.json", line[:150], m.group(1).lower()))
                continue
            m = re.match(r"(PASS|FAIL)\s+firstdays\s+account=(\S+)", line)
            if m:
                out.append((f"qa/firstdays/{m.group(2)}.json", line[:150], m.group(1).lower()))
                continue
            m = re.match(r"(PASS|FAIL)\s+(\S.*)", line)
            if m and os.path.basename(path).startswith("agents"):
                out.append(("tests/js/run-agent-suite.mjs", m.group(2)[:150], m.group(1).lower()))
    return out


def load_logs(paths, missing=None):
    tests = []
    for p in paths:
        if not os.path.isfile(p):
            if missing is not None:
                missing.append(p)
            print(f"qa_report: no log file: {p}; using job outcomes")
            continue
        tests.extend(parse_log(p))
    return tests


def load_reports(paths, missing=None, readable=None):
    """-> all per-test entries; paths that could not be read are appended to `missing` as 'path (reason)'.
    CAS-2232: the basename of every report that was read is appended to `readable`."""
    tests = []
    for p in paths:
        if not os.path.isfile(p):
            if missing is not None:
                missing.append(f"{p}")
            print(f"qa_report: no report file: {p}; using job outcomes")
            continue
        try:
            tests.extend(parse_report(p))
            if readable is not None:
                readable.append(os.path.basename(p))
        except (OSError, ValueError, ET.ParseError, KeyError) as e:
            print(f"qa_report: could not read report {os.path.basename(p)} ({type(e).__name__}); using job outcomes")
    return tests


def parse_expect(specs):
    """CAS-2232: `--expect-report JOB:PREFIX[|PREFIX]=FILE[,FILE]` -> [(job, (prefixes), (files))]: the report files a job
    should have written, and the ref prefixes of the cases those files score."""
    out = []
    for spec in specs or []:
        head, _, files = spec.partition("=")
        job, _, prefixes = head.partition(":")
        out.append((job.strip(), tuple(x for x in prefixes.split("|") if x), tuple(f.strip() for f in files.split(",") if f.strip())))
    return out


def report_gaps(expects, readable, outcomes):
    """CAS-2232: -> [(job, prefixes, [missing file names])] for expected reports that were not read. A job that was
    skipped on purpose has no gap (its cases are already Not run at job level)."""
    have = set(readable)
    out = []
    for job, prefixes, files in expects:
        if (outcomes.get(job) or "").lower() == "skipped":
            continue
        lost = [f for f in files if f not in have]
        if lost:
            out.append((job, prefixes, lost))
    return out


def case_gaps(case, gaps):
    """The gaps whose prefixes match one of the case's file refs."""
    refs = [_norm(r.partition("::")[0]) for r in case.get("refs") or []]
    return [g for g in gaps if any(r.startswith(pre) for r in refs for pre in g[1])]


def case_tests(case, tests):
    """The report entries that belong to a case, from its file refs (`path` or `path::title text`)."""
    found = []
    for ref in case.get("refs") or []:
        path, _, title = ref.partition("::")
        if "/" not in path or not path.endswith((".mjs", ".js", ".py", ".json")):
            continue
        path = _norm(path)
        for f, t, st in tests:
            if (f == path or f.endswith("/" + path) or path.endswith("/" + f)) and (not title or title.lower() in t.lower()):
                found.append((t, st))
    return found


def _ref_matches(ref_path, f):
    path = _norm(ref_path.partition("::")[0])
    return "/" in path and (f == path or f.endswith("/" + path) or path.endswith("/" + f))


def unmapped_failures(cases, tests):
    """CAS-2043: spec files with a failing test that no case refs, sorted. A job that fails because of one of these is
    recorded once against the job (JOB-<job>), never against whichever case happens to share that job."""
    refs = [r for c in cases for r in (c.get("refs") or [])]
    return sorted({f for f, _t, st in tests if st == "fail" and not any(_ref_matches(r, f) for r in refs)})


def case_outcome(case, jobs, outcomes, tests, why="", unmapped=(), gaps=()):
    """-> (state, detail): per-test when the case's tests are in a report, else the job outcome (job-level)."""
    mine = case_tests(case, tests)
    # CAS-2185: a job that hit its time limit reports `cancelled`. Whatever per-test rows it left behind (a partial
    # report from the clock copies that did finish), its cases are never Pass: Not run, saying the job timed out.
    timed_out = [j for j in jobs if (outcomes.get(j) or "").lower() == "cancelled"]
    if timed_out:
        bad = [t for t, st in mine if st == "fail"]
        if bad:
            return "fail", ("failed: " + "; ".join(sorted(set(bad))))[:300]
        return "notrun", ("job " + ", ".join(f"{j}=cancelled" for j in timed_out) + ": timed out before it finished")[:300]
    # CAS-2232: a report that should exist and does not means some of this case's tests never ran. Never Pass:
    # Fail if one of the tests that did run failed, otherwise Not run, naming the missing part.
    lost = case_gaps(case, gaps)
    if lost:
        bad = sorted({t for t, st in mine if st == "fail"})
        if bad:
            return "fail", ("failed: " + "; ".join(bad))[:300]
        names = ", ".join(f for g in lost for f in g[2])
        return "notrun", (f"missing report {names}: part of this case's tests did not run")[:300]
    if mine:
        # CAS-2184: the engine suite reports once per clock copy, so the same title can appear up to four times.
        # One test is one entry: Fail if it failed under any clock, counted once.
        merged = {}
        for t, st in mine:
            prev = merged.get(t)
            merged[t] = "fail" if "fail" in (prev, st) else "pass" if "pass" in (prev, st) else st if st.startswith("blocked") else prev or st
        mine = list(merged.items())
        bad = [t for t, st in mine if st == "fail"]
        if bad:
            return "fail", ("failed: " + "; ".join(bad))[:300]
        # CAS-2320: one test of the case is Blocked: the case is Blocked, whatever else it passed (a passing settings
        # check must not hide a blocked alert check). The reason is the test's own skip reason.
        held = [st.partition(":")[2] for _t, st in mine if st.startswith("blocked")]
        if held:
            return "blocked", "; ".join(dict.fromkeys(held))[:300]
        ran = [t for t, st in mine if st == "pass"]
        return ("pass", f"{len(ran)} tests") if ran else ("notrun", "all skipped")
    # CAS-1905: name the job(s) and their outcome, so "job-level" always says which job wrote nothing and why
    named = ", ".join(f"{j}={outcomes.get(j) or 'unknown'}" for j in jobs)
    reason = "; ".join(x for x in (why, f"job {named}" if named else "") if x)
    state = case_state(jobs, outcomes)
    if state == "fail" and unmapped:
        # CAS-2043: the failure is in a spec no case owns, so this case has no evidence against it; JOB-<job> carries the failure
        return "notrun", f"job-level ({reason}); failure is in unmapped spec: " + ", ".join(unmapped)[:150]
    return state, "job-level" + (f" ({reason})" if reason else "")


def case_results(cases, profile, outcomes, tests=(), why="", gaps=()):
    """-> [(case, state, detail)] for the written cases this workflow run covers."""
    out = []
    unmapped = unmapped_failures(cases, tests)
    for c in cases:
        if case_status(c) == "planned":
            continue
        if "cases" in profile:
            jobs = profile["cases"].get(c["id"])
        else:
            jobs = profile["how"].get(c.get("how")) if case_kind(c) == profile["kind"] else None
            by_ref = sorted({j for r in c.get("refs") or [] for pre, j in profile.get("refjobs", ()) if r.startswith(pre)})
            if jobs and by_ref:
                jobs = by_ref
        # a case whose own tests appear in a report this run is covered even when `how` names no job for it
        if not jobs and not ("cases" not in profile and case_kind(c) == profile["kind"] and case_tests(c, tests)):
            continue
        st, detail = case_outcome(c, jobs or [], outcomes, tests, why, unmapped, gaps)
        out.append((c, st, detail))
    return out


def rollup(cases, profile, outcomes, blocked=False, tests=(), gaps=()):
    """-> {area_id: (result, detail, counts)} for the areas this workflow run covers."""
    per_area = {}
    for c, st, _ in case_results(cases, profile, outcomes, tests, gaps=gaps):
        for a in c.get("area") or []:
            per_area.setdefault(a, []).append((c["id"], st))
    out = {}
    for a, rows in per_area.items():
        states = {s for _, s in rows}
        failed = [i for i, s in rows if s == "fail"]
        held = [i for i, s in rows if s == "blocked"]
        if "fail" in states:
            res = "Fail"
        elif states == {"pass"}:
            res = "Pass"
        elif "pass" in states:
            res = "Partial"
        else:
            res = "Blocked" if blocked or held else "Not run"
        detail = ", ".join(failed)
        if not detail and held:
            detail = "blocked: " + ", ".join(held)
        if not detail and res != "Pass":
            detail = "not run: " + ", ".join(i for i, s in rows if s == "notrun")
        counts = {"cases_total": len(rows), "cases_run": sum(1 for _, s in rows if s not in ("notrun", "blocked")),
                  "cases_pass": sum(1 for _, s in rows if s == "pass"), "cases_fail": len(failed)}
        out[a] = (res, detail[:300], counts)
    return out


def build_info(root=ROOT):
    try:
        with open(os.path.join(root, "version.json"), encoding="utf-8") as fh:
            v = json.load(fh)
        # CAS-2043: version.json is stamped before the commit exists, so it names the PREVIOUS commit; the workflow passes the run's own sha
        return v.get("build"), (os.environ.get("QA_TESTED_COMMIT") or "")[:7] or v.get("commit")
    except (OSError, ValueError):
        return None, None


def run_url(env=os.environ):
    if env.get("GITHUB_RUN_ID") and env.get("GITHUB_REPOSITORY"):
        server = env.get("GITHUB_SERVER_URL", "https://github.com")
        return f'{server}/{env["GITHUB_REPOSITORY"]}/actions/runs/{env["GITHUB_RUN_ID"]}'
    return None


def make_rows(args, outcomes, cases, round_id, build, commit, url, tests=(), gaps=()):
    profile = PROFILES[args.workflow]
    rows = []
    for area, (res, detail, counts) in sorted(rollup(cases, profile, outcomes, args.blocked, tests, gaps).items()):
        rows.append({"round_id": round_id, "build": build, "commit": commit, "env": args.env or profile["env"],
                     "point": args.point or profile["point"], "kind": profile["kind"], "area_id": area,
                     "result": res, "source": f'{profile["source"]} {args.source_job}'.strip(),
                     "detail": detail, "run_url": url, **counts})
    return rows


def make_case_rows(args, outcomes, cases, build, commit, url, tests=(), why="", gaps=()):
    """One qa_case_results row per written case this run covers (round_id is filled in when written)."""
    profile = PROFILES[args.workflow]
    res = {"pass": "Pass", "fail": "Fail", "blocked": "Blocked", "notrun": "Blocked" if args.blocked else "Not run"}
    rows = [{"round_id": None, "build": build, "commit": commit, "env": args.env or profile["env"],
             "point": args.point or profile["point"], "kind": profile["kind"], "case_id": c["id"],
             "result": res[st], "detail": detail, "run_url": url}
            for c, st, detail in case_results(cases, profile, outcomes, tests, why, gaps)]
    # CAS-2232: a missing report is recorded once against its job, so the gap shows red even if no case name it
    for job, _pre, lost in gaps:
        rows.append({"round_id": None, "build": build, "commit": commit, "env": args.env or profile["env"],
                     "point": args.point or profile["point"], "kind": profile["kind"], "case_id": f"JOB-{job}",
                     "result": "Fail", "detail": (f"job {job}: report not written by: " + ", ".join(lost))[:300],
                     "run_url": url})
    # CAS-2043: a failure in a spec no case refs is recorded once against its job, so it still shows red
    files = unmapped_failures(cases, tests)
    for j in sorted({j for c in cases for jl in (profile.get("how") or {}).values() for j in jl} & {k for k, v in outcomes.items() if v == "failure"}) if files else []:
        rows.append({"round_id": None, "build": build, "commit": commit, "env": args.env or profile["env"],
                     "point": args.point or profile["point"], "kind": profile["kind"], "case_id": f"JOB-{j}",
                     "result": "Fail", "detail": (f"job {j}=failure; failing spec with no case ref: " + ", ".join(files))[:300],
                     "run_url": url})
    return rows


COLS = ("round_id", "build", "commit", "env", "point", "kind", "area_id", "result", "source", "detail", "run_url",
        "cases_total", "cases_run", "cases_pass", "cases_fail")
CASE_COLS = ("round_id", "build", "commit", "env", "point", "kind", "case_id", "result", "detail", "run_url")

# CAS-1710: the schema lives here, applied idempotently on every run, so nobody pastes SQL by hand.
SCHEMA = (
    "create table if not exists qa_areas (id text primary key, area_group text, name text, ord int, applies jsonb)",
    "alter table qa_areas add column if not exists area_group text",
    "alter table qa_areas add column if not exists name text",
    "alter table qa_areas add column if not exists ord int",
    "alter table qa_areas add column if not exists applies jsonb",
    "create table if not exists qa_cases (id text primary key, title text, area_ids text[], kind text, how text,"
    " status text check (status in ('written','planned')), updated_at timestamptz)",
    "create table if not exists qa_case_results (id bigserial primary key, at timestamptz default now(), round_id int,"
    " build text, commit text, env text, point int, kind text, case_id text,"
    " result text check (result in ('Pass','Fail','Not run','Blocked')), detail text, run_url text)",
    "alter table qa_results add column if not exists cases_total integer",
    "alter table qa_results add column if not exists cases_run integer",
    "alter table qa_results add column if not exists cases_pass integer",
    "alter table qa_results add column if not exists cases_fail integer",
)


def load_areas(root=ROOT):
    with open(os.path.join(root, "qa", "areas.json"), encoding="utf-8") as fh:
        return json.load(fh)


def sync_inventory(cur, cases, areas, prune=True):
    """CAS-1864: qa_areas.applies is jsonb in the live database (sent as a JSON string cast ::jsonb; a Python list
    is adapted to a Postgres array and is rejected with InvalidTextRepresentation), qa_cases.area_ids is text[]
    (sent as a list of str). Upsert qa_areas from qa/areas.json and qa_cases from qa/cases/*.yaml; with `prune`, delete rows no longer in the repo."""
    for i, a in enumerate(areas):
        cur.execute("insert into qa_areas (id, area_group, name, ord, applies) values (%s,%s,%s,%s,%s::jsonb)"
                    " on conflict (id) do update set area_group=excluded.area_group, name=excluded.name,"
                    " ord=excluded.ord, applies=excluded.applies",
                    [a["id"], a.get("group"), a["name"], i + 1, json.dumps(list(a.get("applies") or []))])
    if prune:
        cur.execute("delete from qa_areas where not (id = any(%s))", [[a["id"] for a in areas]])
    for c in cases:
        cur.execute("insert into qa_cases (id, title, area_ids, kind, how, status, updated_at) values (%s,%s,%s,%s,%s,%s, now())"
                    " on conflict (id) do update set title=excluded.title, area_ids=excluded.area_ids, kind=excluded.kind,"
                    " how=excluded.how, status=excluded.status, updated_at=now()",
                    [c["id"], c.get("title"), list(c.get("area") or []), case_kind(c), c.get("how"), case_status(c)])
    if prune:
        cur.execute("delete from qa_cases where not (id = any(%s))", [[c["id"] for c in cases]])



def parse_dsn(dsn):
    """CAS-1595: split a postgres URL into driver keyword args without a strict URL parser, so a password holding
    reserved characters (@ : / # ?) works whether or not it is percent-encoded. The LAST '@' ends the userinfo."""
    from urllib.parse import unquote
    rest = dsn.split("://", 1)[1] if "://" in dsn else dsn
    userinfo, _, hostpart = rest.rpartition("@")
    user, _, password = userinfo.partition(":")
    hostpart, _, query = hostpart.partition("?")
    hostport, _, dbname = hostpart.partition("/")
    host, _, port = hostport.partition(":")
    kw = {"host": host, "user": unquote(user), "password": unquote(password), "dbname": unquote(dbname) or "postgres"}
    if port:
        kw["port"] = int(port)
    for pair in filter(None, query.split("&")):
        k, _, v = pair.partition("=")
        if k == "sslmode":
            kw["sslmode"] = v
    return kw


NOT_RECORDED = "qa_report: results NOT recorded ({}). Check the QA_DATABASE_URL secret."


def warn_not_recorded(exc):
    """Fixed message only: the error class, never the driver's text (it can echo the connection string)."""
    msg = NOT_RECORDED.format(type(exc).__name__)
    diag = getattr(exc, "diag", None)  # CAS-1780: which table/column Postgres rejected (names only, never values)
    col = ", ".join(x for x in (getattr(diag, "table_name", None), getattr(diag, "column_name", None)) if x)
    if col:
        msg += f" [{col}]"
    stage = getattr(exc, "qa_stage", None)  # CAS-1783: which write step failed (a label only, never a value)
    if stage:
        msg += f" at {stage}"
    print(msg)
    print("::warning::" + msg)


INT_COLS = ("round_id", "build", "point", "cases_total", "cases_run", "cases_pass", "cases_fail")


def as_int(v):
    """CAS-1780: an integer column only ever gets an int or None. '', 'abc', a sha or a run id string -> None
    (Postgres raises InvalidTextRepresentation for a non-numeric string sent to an integer column)."""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    try:
        return int(str(v).strip())
    except ValueError:
        return None


def row_values(row, cols):
    return [as_int(row[c]) if c in INT_COLS else row[c] for c in cols]


SCHEMA_TABLES = ("qa_areas", "qa_cases", "qa_rounds", "qa_results", "qa_case_results")


def describe_schema(dsn, tables=SCHEMA_TABLES):
    """CAS-1783: print each table's column names and data types (never values) so a type mismatch such as
    InvalidTextRepresentation is visible in the run log. Best effort; never raises."""
    try:
        import psycopg
        with psycopg.connect(connect_timeout=15, **parse_dsn(dsn)) as conn:
            cur = conn.cursor()
            cur.execute("select table_name, column_name, data_type, udt_name from information_schema.columns"
                        " where table_schema = 'public' and table_name = any(%s) order by table_name, ordinal_position",
                        [list(tables)])
            by = {}
            for t, c, dt, udt in cur.fetchall():
                by.setdefault(t, []).append(f"{c} {udt if dt in ('USER-DEFINED', 'ARRAY') else dt}")
            for t in tables:
                print(f"qa_report: schema {t}: " + (", ".join(by.get(t, [])) or "(missing)"))
    except Exception as e:  # diagnostics only
        print(f"qa_report: could not describe schema ({type(e).__name__})")


def write_rows(dsn, rows, case_rows=(), cases=None, areas=None, prune=False):
    import psycopg  # installed by the workflow step; imported late so a missing driver only warns
    stage = "connect"
    try:
        with psycopg.connect(connect_timeout=15, **parse_dsn(dsn)) as conn:
            cur = conn.cursor()
            stage = "schema"
            for stmt in SCHEMA:
                cur.execute(stmt)
            # CAS-1751: qa_case_results.case_id / qa_results.area_id can carry a foreign key to the inventory tables, so
            # every run upserts the inventory before inserting results (a ForeignKeyViolation otherwise drops the whole
            # write). Only --sync (areas passed in as `prune`) also deletes rows no longer in the repo.
            stage = "sync qa_areas/qa_cases"
            sync_inventory(cur, cases or [], areas if areas is not None else load_areas(), prune=prune)
            stage = "select qa_rounds"
            cur.execute("select id from qa_rounds where closed_at is null order by started_at desc limit 1")
            r = cur.fetchone()
            rid = r[0] if r else None
            stage = "insert qa_results"
            for row in rows:
                row["round_id"] = rid
                cur.execute(f'insert into qa_results ({", ".join(COLS)}) values ({", ".join(["%s"] * len(COLS))})',
                            row_values(row, COLS))
            stage = "insert qa_case_results"
            for row in case_rows:
                row["round_id"] = rid
                cur.execute(f'insert into qa_case_results ({", ".join(CASE_COLS)}) values ({", ".join(["%s"] * len(CASE_COLS))})',
                            row_values(row, CASE_COLS))
            conn.commit()
    except Exception as e:
        e.qa_stage = stage
        if stage != "connect":
            describe_schema(dsn)
        raise
    return rid


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--workflow", required=True, choices=sorted(PROFILES))
    ap.add_argument("--job", action="append", default=[], help="NAME=success|failure|skipped|cancelled")
    ap.add_argument("--env", choices=("local", "staging", "production"))
    ap.add_argument("--point", type=int)
    ap.add_argument("--source-job", default="")
    ap.add_argument("--blocked", action="store_true", help="cases that did not run are Blocked (prerequisite missing)")
    ap.add_argument("--report", action="append", default=[], help="a Playwright JSON or JUnit XML report (repeatable)")
    ap.add_argument("--log", action="append", default=[], help="a journey/firstdays/agents text log scored per case (CAS-1905)")
    ap.add_argument("--reason", default="", help="CAS-2186: why cases did not run (e.g. the email allowance was used up); shown in each case's detail")
    ap.add_argument("--infra-failed", action="append", default=[], metavar="JOB",
                    help="CAS-2181: this job's browser install failed, so no test ran; its job-level cases are Not run, not Fail")
    ap.add_argument("--expect-report", action="append", default=[], metavar="JOB:PREFIX[|PREFIX]=FILE[,FILE]",
                    help="CAS-2232: report files this job should have written (e.g. every e2e shard); any missing one makes its cases Not run and JOB-<job> Fail")
    ap.add_argument("--sync", action="store_true", help="also sync qa_areas and qa_cases from the repo (qa.yml on staging)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    try:
        outcomes = dict(j.split("=", 1) for j in args.job)
        for j in args.infra_failed:
            outcomes[j] = "skipped"
        build, commit = build_info()
        cases = load_cases()
        missing = []
        readable = []
        tests = load_reports(args.report, missing, readable)
        gaps = report_gaps(parse_expect(args.expect_report), readable, outcomes)
        tests += load_logs(args.log, missing)
        why = ("no report file: " + ", ".join(missing))[:200] if missing else             ("no per-test report for this job" if not tests else "this case has no spec ref in this run's reports")
        if args.reason:
            why = (args.reason + "; " + why)[:200]
        rows = make_rows(args, outcomes, cases, None, build, commit, run_url(), tests, gaps)
        case_rows = make_case_rows(args, outcomes, cases, build, commit, run_url(), tests, why, gaps)
        if args.dry_run:
            print(json.dumps({"results": rows, "case_results": case_rows}, indent=1))
            return 0
        dsn = os.environ.get("QA_DATABASE_URL", "").strip()
        if not dsn:
            print("qa_report: QA_DATABASE_URL is not set - results not recorded (not a failure)")
            return 0
        job_cases = [{"id": r["case_id"], "title": "Job-level failure with no case ref", "how": "sql", "part": "A", "area": []}
                     for r in case_rows if r["case_id"].startswith("JOB-")]
        rid = write_rows(dsn, rows, case_rows, cases + job_cases, load_areas(), prune=args.sync)
        print(f"qa_report: wrote {len(rows)} area rows and {len(case_rows)} case rows (round {rid}) for {args.workflow}")
    except Exception as e:  # reporting must never turn a check red
        warn_not_recorded(e)
    return 0


if __name__ == "__main__":
    sys.exit(main())
