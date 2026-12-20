"""CAS-2308: the staging-alerts check fails when the schedule is off and passes when it runs."""
import datetime as dt
import io
import os
import sys
import unittest
import urllib.error

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import staging_alerts_check as c  # noqa: E402

NOW = dt.datetime(2026, 12, 20, 12, 0, tzinfo=dt.timezone.utc)
JOB = [{"steps": [{"name": "Run monitor phase find on staging", "conclusion": "success"}]}]


def run(hours_ago, event="schedule", concl="success"):
    return {"id": 1, "event": event, "conclusion": concl,
            "created_at": (NOW - dt.timedelta(hours=hours_ago)).isoformat()}


class Check(unittest.TestCase):
    def test_find_passes_when_scheduled_run_recent(self):
        self.assertTrue(c.find_phase_ok([run(5)], lambda i: JOB, NOW)[0])

    def test_find_fails_when_schedule_disabled(self):
        self.assertFalse(c.find_phase_ok([], lambda i: JOB, NOW)[0])

    def test_find_fails_when_stale_manual_or_failed(self):
        self.assertFalse(c.find_phase_ok([run(30)], lambda i: JOB, NOW)[0])
        self.assertFalse(c.find_phase_ok([run(5, event="workflow_dispatch")], lambda i: JOB, NOW)[0])
        self.assertFalse(c.find_phase_ok([run(5, concl="failure")], lambda i: JOB, NOW)[0])

    def test_find_fails_when_find_step_did_not_run(self):
        other = [{"steps": [{"name": "Run monitor phase email on staging", "conclusion": "success"}]}]
        self.assertFalse(c.find_phase_ok([run(5)], lambda i: other, NOW)[0])

    def test_404_is_a_plain_line_not_a_traceback(self):
        def get(url):
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, io.BytesIO())
        self.assertIsNone(c.workflow_runs(get, "u", "alerts-staging.yml"))
        self.assertEqual(c.missing_twin_line("alerts-staging.yml"),
                         "alerts-staging.yml: not on the default branch yet \u2014 it has never run on staging; "
                         "it starts after the next release")

    def test_other_http_errors_still_raise(self):
        def get(url):
            raise urllib.error.HTTPError(url, 500, "boom", {}, io.BytesIO())
        with self.assertRaises(urllib.error.HTTPError):
            c.workflow_runs(get, "u", "alerts-staging.yml")

    def test_rows(self):
        fresh = {"user_id": "u1", "found_at": (NOW - dt.timedelta(days=1)).isoformat()}
        old = {"user_id": "u1", "found_at": (NOW - dt.timedelta(days=9)).isoformat()}
        self.assertTrue(c.scheduled_rows_ok({"u1"}, [fresh], NOW)[0])
        self.assertFalse(c.scheduled_rows_ok({"u1"}, [old], NOW)[0])
        self.assertFalse(c.scheduled_rows_ok({"u2"}, [fresh], NOW)[0])
        self.assertFalse(c.scheduled_rows_ok({"u1"}, [], NOW)[0])

    def test_workflow_is_staging_only_and_prod_unchanged(self):
        w = yaml.safe_load(open(os.path.join(ROOT, ".github/workflows/alerts-staging.yml"), encoding="utf-8"))
        self.assertEqual(w["jobs"]["send"]["environment"], "staging")
        self.assertEqual(w["jobs"]["send"]["env"]["CASCADE_ENV"], "staging")
        raw = open(os.path.join(ROOT, ".github/workflows/alerts-staging.yml"), encoding="utf-8").read()
        self.assertNotIn("secrets.SITE_URL", raw)  # the repo SITE_URL is the production url
        p = yaml.safe_load(open(os.path.join(ROOT, ".github/workflows/alerts.yml"), encoding="utf-8"))
        self.assertEqual(p["jobs"]["send"]["environment"], "production")


if __name__ == "__main__":
    unittest.main()
