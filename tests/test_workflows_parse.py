"""CAS-1542 — every .github/workflows/*.yml must parse as YAML.

A workflow that doesn't parse can't run (and GitHub reports a red run on every push), so a
broken one must fail `npm run qa` rather than go unseen.
"""
import glob
import os
import re
import unittest

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKFLOWS = sorted(glob.glob(os.path.join(ROOT, ".github", "workflows", "*.yml")))


class WorkflowsParse(unittest.TestCase):
    def test_workflows_exist(self):
        self.assertTrue(WORKFLOWS, "no workflow files found")

    def test_every_workflow_parses(self):
        for path in WORKFLOWS:
            with self.subTest(workflow=os.path.basename(path)):
                with open(path, encoding="utf-8") as f:
                    yaml.safe_load(f)

    def test_playwright_jobs_pin_ubuntu_2404(self):
        """CAS-1560 — Playwright WebKit isn't supported on ubuntu-latest (26.04); pin 24.04."""
        pw = re.compile(r"playwright (install|test)|test:e2e|test:e2e:full|test:integrity")
        for path in WORKFLOWS:
            with open(path, encoding="utf-8") as f:
                doc = yaml.safe_load(f)
            for name, job in (doc.get("jobs") or {}).items():
                runs = "\n".join(str(s.get("run", "")) for s in job.get("steps", []) or [])
                if pw.search(runs):
                    with self.subTest(workflow=os.path.basename(path), job=name):
                        self.assertEqual(job.get("runs-on"), "ubuntu-24.04")

    def test_deployed_smoke_job_limit_covers_install_and_check(self):
        """CAS-2283 - the job limit must be at least the install step's limit plus the check step's limit."""
        path = os.path.join(ROOT, ".github", "workflows", "deployed-smoke.yml")
        with open(path, encoding="utf-8") as f:
            job = yaml.safe_load(f)["jobs"]["deployed-smoke"]
        steps = {s.get("id"): s for s in job["steps"] if s.get("id")}
        install, check = steps["install"]["timeout-minutes"], steps["smoke"]["timeout-minutes"]
        self.assertGreaterEqual(job["timeout-minutes"], install + check,
                                "job limit is smaller than install limit + check limit")

    def test_unittest_jobs_install_pyyaml_when_tests_import_yaml(self):
        """CAS-1561 — a job running `python -m unittest ... <dir>` over a folder whose tests
        import yaml must `pip install pyyaml` in that job."""
        yaml_import = re.compile(r"^\s*(import yaml|from yaml\b)", re.M)
        for path in WORKFLOWS:
            with open(path, encoding="utf-8") as f:
                doc = yaml.safe_load(f)
            for name, job in (doc.get("jobs") or {}).items():
                runs = "\n".join(str(s.get("run", "")) for s in job.get("steps", []) or [])
                dirs = re.findall(r"python -m unittest discover -s (\S+)", runs)
                needs = False
                for d in dirs:
                    for tf in glob.glob(os.path.join(ROOT, d, "**", "*.py"), recursive=True):
                        with open(tf, encoding="utf-8") as f:
                            if yaml_import.search(f.read()):
                                needs = True
                if needs:
                    with self.subTest(workflow=os.path.basename(path), job=name):
                        self.assertRegex(runs, r"pip install[^\n]*pyyaml")


if __name__ == "__main__":
    unittest.main()
