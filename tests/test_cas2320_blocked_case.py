"""CAS-2320: one case can be Blocked with its reason, and a passing settings check never hides a Blocked alert check."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ci"))
import qa_report  # noqa: E402

PROFILE = qa_report.PROFILES["deployed-smoke"]
SPEC = "tests/e2e-deployed/deployed-areas.spec.mjs"
REASON = "BLOCKED: the scheduled staging alerts have never run: alerts-staging.yml is not on main yet"
CASES = [
    {"id": "R-70", "how": "browser", "kind": "real", "part": "D", "area": ["alerts-inapp"], "refs": [SPEC + "::REAL-070"]},
    {"id": "R-80", "how": "browser", "kind": "real", "part": "D", "area": ["invites"], "refs": [SPEC + "::REAL-080"]},
]


def report(tests):
    """A Playwright JSON report: tests = [(title, status, annotations)]."""
    specs = [{"title": t, "file": SPEC, "tests": [{"status": st, "annotations": ann}]} for t, st, ann in tests]
    return {"suites": [{"title": SPEC, "file": SPEC, "specs": specs}]}


def parsed(rep):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as fh:
        json.dump(rep, fh)
    try:
        return qa_report.parse_report(fh.name)
    finally:
        os.unlink(fh.name)


SKIP = [{"type": "skip", "description": REASON}]


class BlockedCase(unittest.TestCase):
    def results(self, tests):
        return {c["id"]: (st, d) for c, st, d in qa_report.case_results(CASES, PROFILE, {"deployed-smoke": "success"}, parsed(report(tests)))}

    def test_settings_pass_and_alert_check_blocked_is_blocked_with_reason(self):
        got = self.results([("REAL-070 settings switch", "expected", []), ("REAL-070 scheduled output", "skipped", SKIP), ("REAL-080 invite", "expected", [])])
        self.assertEqual(got["R-70"][0], "blocked")
        self.assertIn("alerts-staging.yml is not on main", got["R-70"][1])
        self.assertEqual(got["R-80"][0], "pass")   # a blocked alert case does not touch another case

    def test_plain_skip_is_still_not_run(self):
        got = self.results([("REAL-070 settings switch", "skipped", [{"type": "skip", "description": "some other reason"}])])
        self.assertEqual(got["R-70"][0], "notrun")

    def test_a_failure_beats_blocked(self):
        got = self.results([("REAL-070 settings switch", "unexpected", []), ("REAL-070 scheduled output", "skipped", SKIP)])
        self.assertEqual(got["R-70"][0], "fail")

    def test_both_passing_is_pass(self):
        got = self.results([("REAL-070 settings switch", "expected", []), ("REAL-070 scheduled output", "expected", [])])
        self.assertEqual(got["R-70"][0], "pass")

    def test_area_and_case_rows_read_blocked_without_the_run_wide_flag(self):
        tests = parsed(report([("REAL-070 settings switch", "expected", []), ("REAL-070 scheduled output", "skipped", SKIP)]))
        area = qa_report.rollup(CASES, PROFILE, {"deployed-smoke": "success"}, blocked=False, tests=tests)
        self.assertEqual(area["alerts-inapp"][0], "Blocked")
        self.assertIn("R-70", area["alerts-inapp"][1])

        class A:
            workflow, env, point, source_job, blocked = "deployed-smoke", None, None, "", False
        rows = qa_report.make_case_rows(A, {"deployed-smoke": "success"}, CASES, "b", "c", None, tests)
        r70 = next(r for r in rows if r["case_id"] == "R-70")
        self.assertEqual(r70["result"], "Blocked")
        self.assertIn("never run", r70["detail"])

    def test_mixed_area_with_a_pass_and_a_blocked_case_is_partial(self):
        cases = [dict(CASES[0]), dict(CASES[0], id="R-71", refs=[SPEC + "::REAL-071"])]
        tests = parsed(report([("REAL-070 x", "expected", []), ("REAL-071 y", "skipped", SKIP)]))
        self.assertEqual(qa_report.rollup(cases, PROFILE, {"deployed-smoke": "success"}, tests=tests)["alerts-inapp"][0], "Partial")


if __name__ == "__main__":
    unittest.main()
