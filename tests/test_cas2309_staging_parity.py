"""CAS-2309: every scheduled production workflow has a staging twin; the check fails when a twin stops running."""
import datetime as dt
import os
import sys
import unittest

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import staging_parity_check as c  # noqa: E402

NOW = dt.datetime(2026, 12, 20, 12, 0, tzinfo=dt.timezone.utc)
WF = os.path.join(ROOT, ".github", "workflows")


def run(h, event="schedule", concl="success"):
    return {"event": event, "conclusion": concl, "created_at": (NOW - dt.timedelta(hours=h)).isoformat()}


class Parity(unittest.TestCase):
    def test_twin_ok(self):
        self.assertTrue(c.twin_ok([run(3)], NOW)[0])

    def test_twin_fails_when_disabled_stale_manual_or_failed(self):
        self.assertFalse(c.twin_ok([], NOW)[0])
        self.assertFalse(c.twin_ok([run(30)], NOW)[0])
        self.assertFalse(c.twin_ok([run(3, event="workflow_dispatch")], NOW)[0])
        self.assertFalse(c.twin_ok([run(3, concl="failure")], NOW)[0])

    def test_every_production_job_has_a_twin_file(self):
        jobs = c.production_jobs(WF)
        for want in ("daily.yml", "recommend.yml", "metrics-report.yml", "uptime.yml", "alerts.yml"):
            self.assertIn(want, jobs)
        for fn in jobs:
            self.assertTrue(os.path.exists(os.path.join(WF, c.twin(fn))), fn)

    def test_twins_are_staging_only_and_never_commit(self):
        for fn in ("daily", "recommend", "metrics-report", "uptime"):
            raw = open(os.path.join(WF, fn + "-staging.yml"), encoding="utf-8").read()
            w = yaml.safe_load(raw)
            for j in w["jobs"].values():
                self.assertEqual(j["environment"], "staging")
                self.assertEqual(j["env"]["CASCADE_ENV"], "staging")
            self.assertNotIn("git push", raw)
            self.assertNotIn("gh workflow run", raw)
            self.assertNotIn("secrets.SITE_URL", raw)
            prod = yaml.safe_load(open(os.path.join(WF, fn + ".yml"), encoding="utf-8"))
            self.assertEqual(prod["jobs"][next(iter(prod["jobs"]))]["environment"], "production")


if __name__ == "__main__":
    unittest.main()
