"""CAS-2006 - simulate.yml carries the human-test step (human-test-day.yml is staging-only, so it has no Run button)."""
import os
import unittest

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, ".github", "workflows", "simulate.yml")
HUMAN_INPUTS = ["human_email", "human_day", "human_timeline", "human_restore_to", "human_clear", "human_send"]


def load():
    with open(PATH, encoding="utf-8") as f:
        doc = yaml.safe_load(f)
    # PyYAML reads the bare `on` key as boolean True
    trigger = doc.get("on", doc.get(True))
    return doc, trigger["workflow_dispatch"]["inputs"], doc["jobs"]["simulate"]


class SimulateHumanMode(unittest.TestCase):
    def test_environment_and_inputs(self):
        _, inputs, job = load()
        self.assertEqual(job["environment"], "staging")
        self.assertEqual(job["env"]["CASCADE_ENV"], "staging")
        for name in HUMAN_INPUTS:
            self.assertIn(name, inputs)
        for name in ("journey", "send", "firstdays"):
            self.assertIn(name, inputs)
        self.assertLessEqual(len(inputs), 10)
        self.assertEqual(inputs["human_clear"]["default"], False)
        self.assertEqual(inputs["human_send"]["default"], True)

    def test_human_step_uses_env_only_and_follows_refusal(self):
        _, _, job = load()
        steps = job["steps"]
        idx = [i for i, s in enumerate(steps) if "qa.sim.advance_day" in str(s.get("run", ""))]
        self.assertEqual(len(idx), 1)
        step = steps[idx[0]]
        run = step["run"]
        self.assertIn("qa.sim.film_timeline", run)
        self.assertNotIn("${{", run)
        self.assertNotIn("inputs.", run)
        for key in ("EMAIL", "DAY", "SEND", "RESTORE_TO", "TIMELINE", "CLEAR", "ALERT_ANSWER_SECRET",
                    "RESEND_API_KEY", "CASCADE_EMAIL_FROM", "CASCADE_SITE_URL", "SUPABASE_DB_URL"):
            self.assertIn(key, step["env"])
        refuse = [i for i, s in enumerate(steps) if "ypccfyatejejslzlfrbf" in str(s.get("run", ""))
                  and "SUPABASE_DB_URL" in str(s.get("run", ""))]
        self.assertTrue(refuse)
        self.assertLess(max(refuse), idx[0])
        self.assertEqual(steps[0]["with"]["fetch-depth"], 0)

    def test_journeys_and_firstdays_skip_in_human_mode(self):
        _, _, job = load()
        for s in job["steps"]:
            run = str(s.get("run", ""))
            if "monitor.journey" in run or "monitor.firstdays" in run:
                self.assertIn("inputs.human_email == ''", s["if"])
                self.assertIn("!inputs.human_clear", s["if"])


if __name__ == "__main__":
    unittest.main()
