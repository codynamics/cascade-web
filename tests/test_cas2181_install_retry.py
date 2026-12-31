"""CAS-2181: the Playwright install retry frees the apt/dpkg lock before retrying, and an install failure is reported Not run."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "ci"))
import qa_report  # noqa: E402

SCRIPT = os.path.join(ROOT, "ci", "install-playwright.sh")


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as fh:
        return fh.read()


@unittest.skipUnless(shutil.which("bash") and shutil.which("timeout"), "needs bash and timeout")
class RetryGetsTheLock(unittest.TestCase):
    def run_script(self, clean_cmd, d):
        # attempt 1 "holds the lock" and overruns the timeout; later attempts fail while the holder marker exists
        cmd = (f'if [ -f "{d}/holder" ]; then echo "Could not get lock"; exit 1; '
               f'elif [ -f "{d}/ran" ]; then exit 0; else touch "{d}/holder" "{d}/ran"; sleep 5; fi')
        env = dict(os.environ, PW_INSTALL_CMD=cmd, PW_INSTALL_TIMEOUT="1", PW_RETRY_SLEEP="0", PW_CLEAN_CMD=clean_cmd, PW_APT_UPDATE_CMD="true")
        return subprocess.run(["bash", SCRIPT.replace(os.sep, "/")], env=env, capture_output=True, text=True, timeout=60)

    def test_second_attempt_gets_the_lock_after_cleanup(self):
        with tempfile.TemporaryDirectory() as d:
            d = d.replace(os.sep, "/")
            r = self.run_script(f'rm -f "{d}/holder"', d)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("attempt 1 failed or timed out", r.stdout)

    def test_without_cleanup_every_retry_stays_locked(self):
        with tempfile.TemporaryDirectory() as d:
            d = d.replace(os.sep, "/")
            r = self.run_script("true", d)
            self.assertEqual(r.returncode, 1)


@unittest.skipUnless(shutil.which("bash") and shutil.which("timeout"), "needs bash and timeout")
class Cas2231ThirdPartySource(unittest.TestCase):
    """CAS-2231: an unreachable third-party apt source must not fail the install; a failing Ubuntu source must."""

    def run_script(self, update_out, d):
        # the install only succeeds once the disable hook has run (i.e. the bad source was switched off)
        env = dict(os.environ,
                   PW_APT_UPDATE_CMD=f"printf '%s\\n' '{update_out}'; exit 100",
                   PW_DISABLE_CMD=f'echo "$1" >> "{d}/disabled"',
                   PW_INSTALL_CMD=f'echo x >> "{d}/tries"; test -f "{d}/disabled"',
                   PW_INSTALL_TIMEOUT="30", PW_RETRY_SLEEP="0", PW_CLEAN_CMD="true")
        return subprocess.run(["bash", SCRIPT.replace(os.sep, "/")], env=env, capture_output=True, text=True, timeout=60)

    def test_failing_third_party_source_is_skipped_and_install_succeeds(self):
        with tempfile.TemporaryDirectory() as d:
            d = d.replace(os.sep, "/")
            r = self.run_script("Err:3 https://packages.microsoft.com/ubuntu/24.04/prod noble InRelease", d)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("packages.microsoft.com", open(d + "/disabled").read())

    def test_failing_ubuntu_source_still_fails_after_all_attempts(self):
        with tempfile.TemporaryDirectory() as d:
            d = d.replace(os.sep, "/")
            r = self.run_script("Err:1 http://azure.archive.ubuntu.com/ubuntu noble InRelease", d)
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            self.assertFalse(os.path.exists(d + "/disabled"))
            self.assertEqual(len(open(d + "/tries").read().split()), 6)  # CAS-2430: 6 shorter attempts
            self.assertIn("browser install failed, no test ran", r.stdout)

    def test_cas2430_apt_cache_save_can_read_root_only_files(self):
        wf = read(".github", "workflows", "qa.yml")
        self.assertEqual(wf.count("sudo chmod -R a+rX /var/cache/apt/archives"), 2)
        self.assertEqual(wf.count("Save apt archives (kept even when the install failed)"), 2)

    def test_qa_gate_installs_through_the_script_and_capture_tolerates_no_log(self):
        wf = read(".github", "workflows", "qa.yml")
        self.assertEqual(wf.count("bash ci/install-playwright.sh"), 2)
        self.assertNotIn("npx playwright install", wf)
        self.assertEqual(wf.count("no test ran (no "), 2)


class WorkflowsAndReport(unittest.TestCase):
    def test_every_retry_loop_uses_the_script(self):
        for wf in ("nightly-qa.yml", "deployed-smoke.yml"):
            text = read(".github", "workflows", wf)
            self.assertNotIn("for attempt in 1 2 3", text, wf)
            self.assertIn("bash ci/install-playwright.sh", text, wf)

    def test_script_releases_lock_and_configures_dpkg(self):
        s = read("ci", "install-playwright.sh")
        for needle in ("pkill", "fuser", "dpkg --configure -a"):
            self.assertIn(needle, s)

    def test_install_failure_cases_are_not_run(self):
        case = {"id": "INV-001", "how": "browser", "part": "A", "area": ["login"], "refs": ["tests/e2e/inv.spec.mjs"]}
        profile = qa_report.PROFILES["nightly-qa"]
        # the shard report never existed; the e2e job failed (install) -> job-level; infra-failed turns that into Not run
        failed = qa_report.case_results([case], profile, {"e2e": "failure"}, [])
        self.assertEqual(failed[0][1], "fail")
        infra = qa_report.case_results([case], profile, {"e2e": "skipped"}, [])
        self.assertEqual(infra[0][1], "notrun")

    def test_cli_flag_marks_job_not_run(self):
        out = subprocess.run([sys.executable, os.path.join(ROOT, "ci", "qa_report.py"), "--workflow", "nightly-qa",
                              "--job", "e2e=failure", "--infra-failed", "e2e", "--dry-run"],
                             capture_output=True, text=True, cwd=ROOT)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertNotIn('"result": "Fail"', out.stdout)

    def test_report_job_passes_the_flag_when_a_marker_exists(self):
        wf = read(".github", "workflows", "nightly-qa.yml")
        self.assertIn("--infra-failed e2e", wf)
        self.assertIn("install-failed-e2e-", wf)
        self.assertIn("install-failed-integrity.txt", wf)


if __name__ == "__main__":
    unittest.main()
