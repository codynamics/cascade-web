"""CAS-2185: a qa.yml job that times out (result `cancelled`) must not pass the push gate.

The job-level `if:` of mark-on-staging, on-failure and alert is evaluated here against the three situations that
matter: a job timed out, a job failed, the whole run was replaced by a newer push. Plus the consecutive-red count
(scripts/send_alert.py) and the QA record (ci/qa_report.py).
"""
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, os.path.join(ROOT, "ci"))
import send_alert  # noqa: E402
import qa_report  # noqa: E402

JOBS = ["build-check", "engine", "data", "monitor", "lint", "scheduler", "e2e", "integrity"]


def job_if(job):
    text = open(os.path.join(ROOT, ".github", "workflows", "qa.yml"), encoding="utf-8").read()
    block = re.search(r"^  " + re.escape(job) + r":\n(.*?)(?=^  [A-Za-z0-9_-]+:\n|\Z)", text, re.S | re.M).group(1)
    m = re.search(r"^    if: (.+)$", block, re.M)
    expr = m.group(1).strip()
    return expr[3:-2].strip() if expr.startswith("${{") else expr


def evaluate(expr, results, run_cancelled):
    """Tiny evaluator for the subset of GitHub expressions the three gate jobs use."""
    values = list(results.values())
    py = expr
    py = re.sub(r"contains\(needs\.\*\.result,\s*'(\w+)'\)", lambda m: repr(m.group(1) in values), py)
    py = py.replace("!cancelled()", repr(not run_cancelled))
    py = py.replace("failure()", repr(not run_cancelled and "failure" in values))
    py = py.replace("&&", " and ").replace("||", " or ")
    py = re.sub(r"!(?=\s*(True|False))", " not ", py)
    py = re.sub(r"!\s*(?=\()", " not ", py)
    return bool(eval(py, {"__builtins__": {}}))


def results(**over):
    r = {j: "success" for j in JOBS}
    r.update({k.replace("_", "-"): v for k, v in over.items()})
    return r


class GateConditionTests(unittest.TestCase):
    def gate(self, res, replaced=False):
        return {j: evaluate(job_if(j), res, replaced) for j in ("mark-on-staging", "on-failure", "alert")}

    def test_job_timed_out_requeues_and_alerts_but_never_marks(self):
        g = self.gate(results(engine="cancelled"))
        self.assertEqual(g, {"mark-on-staging": False, "on-failure": True, "alert": True})

    def test_job_failed_requeues_and_alerts_but_never_marks(self):
        g = self.gate(results(data="failure"))
        self.assertEqual(g, {"mark-on-staging": False, "on-failure": True, "alert": True})

    def test_run_replaced_by_newer_push_does_nothing(self):
        g = self.gate(results(engine="cancelled", data="cancelled"), replaced=True)
        self.assertEqual(g, {"mark-on-staging": False, "on-failure": False, "alert": False})

    def test_green_run_still_marks_and_does_not_alert(self):
        g = self.gate(results())
        self.assertEqual(g, {"mark-on-staging": True, "on-failure": False, "alert": False})

    def test_mark_on_staging_cannot_run_with_any_job_not_success(self):
        expr = job_if("mark-on-staging")
        for job in JOBS:
            for bad in ("failure", "cancelled", "skipped"):
                self.assertFalse(evaluate(expr, results(**{job: bad}), False), f"{job}={bad}")

    def test_on_failure_names_a_timed_out_job(self):
        # CAS-2254: CAS-2246 moved the step into ci/determine_failed_jobs.sh; qa.yml must still call it
        qa = open(os.path.join(ROOT, ".github", "workflows", "qa.yml"), encoding="utf-8").read()
        self.assertIn("ci/determine_failed_jobs.sh", qa)
        text = open(os.path.join(ROOT, "ci", "determine_failed_jobs.sh"), encoding="utf-8").read()
        self.assertIn('"$result" = "cancelled"', text)
        self.assertIn("(timed out)", text)


def _run(conclusion, created, timed_out=False):
    return {"conclusion": conclusion, "created_at": created, "timed_out": timed_out}


class StreakTests(unittest.TestCase):
    def test_timed_out_run_counts_as_red(self):
        prior = [_run("cancelled", "2026-11-16T09:00:00Z", True), _run("success", "2026-11-16T08:00:00Z")]
        ts = send_alert._parse_ts("2026-11-16T10:00:00Z")
        send, count, _, _ = send_alert.streak_decision(prior, ts, 2, 0)
        self.assertTrue(send)
        self.assertEqual(count, 2)

    def test_replaced_run_is_still_ignored(self):
        prior = [_run("cancelled", "2026-11-16T09:00:00Z", False), _run("success", "2026-11-16T08:00:00Z")]
        ts = send_alert._parse_ts("2026-11-16T10:00:00Z")
        send, count, _, _ = send_alert.streak_decision(prior, ts, 2, 0)
        self.assertFalse(send)
        self.assertEqual(count, 1)

    def test_run_timed_out_reads_on_failure_job(self):
        from unittest import mock
        timed = {"jobs": [{"name": "engine", "conclusion": "cancelled"}, {"name": "on-failure", "conclusion": "success"}]}
        replaced = {"jobs": [{"name": "engine", "conclusion": "cancelled"}, {"name": "on-failure", "conclusion": "skipped"}]}
        with mock.patch.object(send_alert, "_api_get", return_value=timed):
            self.assertTrue(send_alert.run_timed_out("o/r", 1, "t"))
        with mock.patch.object(send_alert, "_api_get", return_value=replaced):
            self.assertFalse(send_alert.run_timed_out("o/r", 2, "t"))


class QaReportTests(unittest.TestCase):
    CASE = {"id": "X-1", "refs": ["tests/js/a.test.mjs"], "how": "unit"}

    def test_timed_out_job_is_never_pass_even_with_a_partial_report(self):
        tests = [("tests/js/a.test.mjs", "a works", "pass")]
        state, detail = qa_report.case_outcome(self.CASE, ["engine"], {"engine": "cancelled"}, tests)
        self.assertEqual(state, "notrun")
        self.assertIn("timed out", detail)

    def test_timed_out_job_without_report_says_timed_out(self):
        state, detail = qa_report.case_outcome(self.CASE, ["engine"], {"engine": "cancelled"}, [])
        self.assertEqual(state, "notrun")
        self.assertIn("timed out", detail)

    def test_a_real_failure_in_a_timed_out_job_stays_fail(self):
        tests = [("tests/js/a.test.mjs", "a works", "fail")]
        state, _ = qa_report.case_outcome(self.CASE, ["engine"], {"engine": "cancelled"}, tests)
        self.assertEqual(state, "fail")


if __name__ == "__main__":
    unittest.main()
