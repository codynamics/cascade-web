"""CAS-2186: the real-site check must not burn the shared email allowance.

1. The path rule (ci/smoke_gate.py): which pushes start deployed-smoke.yml.
2. The workflow is wired to it (gate job, main job needs it, still runs for manual/called runs).
3. A refused-for-allowance run is recorded Blocked with the reason, never Pass.
"""
import contextlib
import io
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "ci"))
import smoke_gate  # noqa: E402
import qa_report  # noqa: E402


class PathRule(unittest.TestCase):
    def run_for(self, *files, stamp_only=False):
        return smoke_gate.needs_smoke(list(files), stamp_only)[0]

    def test_tests_only_push_does_not_start_the_check(self):
        self.assertFalse(self.run_for("tests/js/a.test.mjs", "tests/e2e/smoke.spec.mjs", "qa/cases/real-areas.yaml",
                                      "docs/x.md", "state/health.json", "build-info.js", "version.json"))

    def test_site_and_deploy_changes_start_it(self):
        for path in ("app_template.html", "index.html", "supabase/schema.sql", "supabase/functions/x/index.ts", "monitor/run.py",
                     "tests/e2e-deployed/deployed-smoke.spec.mjs", "tests/e2e-deployed/allowance.mjs",
                     ".github/workflows/deployed-smoke.yml", "poc_pipeline.py", "ci/qa_report.py", "catalogue.json"):
            self.assertTrue(self.run_for(path), path)

    def test_one_site_file_among_ignorable_ones_starts_it(self):
        self.assertTrue(self.run_for("tests/js/a.test.mjs", "docs/x.md", "app_template.html"))

    def test_index_html_counts_unless_only_its_stamp_changed(self):
        self.assertTrue(self.run_for("index.html", "build-info.js", "version.json"))
        self.assertFalse(self.run_for("index.html", "build-info.js", "version.json", stamp_only=True))

    def test_no_file_list_or_unknown_base_runs_the_check(self):
        self.assertTrue(smoke_gate.needs_smoke([])[0])
        self.assertTrue(smoke_gate.decide("0" * 40, "HEAD")[0])
        self.assertTrue(smoke_gate.decide("deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", "HEAD")[0])


class WorkflowWiring(unittest.TestCase):
    text = open(os.path.join(ROOT, ".github", "workflows", "deployed-smoke.yml"), encoding="utf-8").read()

    def test_gate_job_feeds_the_real_site_job(self):
        self.assertIn("python ci/smoke_gate.py", self.text)
        self.assertIn("needs: gate", self.text)
        self.assertIn("if: needs.gate.outputs.run == 'true'", self.text)
        # manual and called runs always run the check
        self.assertIn('echo "run=true"', self.text)

    def test_allowance_is_recorded_blocked_and_codes_are_counted(self):
        self.assertIn("EMAIL ALLOWANCE USED UP", self.text)
        self.assertIn("--blocked", self.text)
        self.assertIn("Sign-in codes requested this run", self.text)


class AllowanceRecording(unittest.TestCase):
    def dry_run(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            qa_report.main(["--workflow", "deployed-smoke", "--source-job", "deployed-smoke", "--dry-run", *args])
        return json.loads(out.getvalue())

    def test_refused_run_is_blocked_with_the_reason_never_pass(self):
        res = self.dry_run("--job", "deployed-smoke=skipped", "--blocked", "--reason", "EMAIL ALLOWANCE USED UP (test)")
        self.assertTrue(res["case_results"])
        self.assertEqual({r["result"] for r in res["case_results"]}, {"Blocked"})
        self.assertTrue(all("EMAIL ALLOWANCE USED UP" in r["detail"] for r in res["case_results"]))
        self.assertNotIn("Pass", {r["result"] for r in res["results"]})
        self.assertNotIn("Fail", {r["result"] for r in res["results"]})


if __name__ == "__main__":
    unittest.main()
