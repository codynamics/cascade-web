"""CAS-2246: the on-failure "Determine failed job(s)" step must finish under bash -e whatever detail files exist."""
import os, shutil, subprocess, tempfile, unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SCRIPT = os.path.join(ROOT, "ci", "determine_failed_jobs.sh")
BASH = shutil.which("bash")


def run_step(files, results):
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "qa-failures"))
        for name, text in files.items():
            with open(os.path.join(d, "qa-failures", name), "w", newline="\n") as f:
                f.write(text)
        envf = os.path.join(d, "github_env")
        open(envf, "w").close()
        env = dict(os.environ, GITHUB_ENV=envf)
        for k in ("BUILD_CHECK", "ENGINE", "DATA", "MONITOR", "LINT", "SCHEDULER", "E2E", "INTEGRITY"):
            env[k] = results.get(k, "success")
        p = subprocess.run([BASH, "-e", SCRIPT], cwd=d, env=env, capture_output=True, text=True)
        out = {}
        for line in open(envf, encoding="utf-8").read().splitlines():
            k, _, v = line.partition("=")
            out[k] = v
        return p, out


@unittest.skipUnless(BASH, "bash not available")
class OnFailureStepTests(unittest.TestCase):
    def check(self, files, results):
        p, out = run_step(files, results)
        self.assertEqual(p.returncode, 0, p.stderr)
        for k in ("FAILED_JOBS", "FAILURE_DETAIL", "FAILURE_BY_JOB"):
            self.assertIn(k, out)
        return out

    def test_no_detail_files(self):
        out = self.check({}, {"BUILD_CHECK": "failure", "E2E": "failure"})
        self.assertEqual(out["FAILED_JOBS"], "build-check, e2e")
        self.assertEqual(out["FAILURE_DETAIL"], "(no failure detail captured)")
        self.assertEqual(out["FAILURE_BY_JOB"], "")

    def test_only_e2e_files(self):
        out = self.check({"e2e-2.txt": "[shard 2/6]\nboom\n"}, {"E2E": "failure"})
        self.assertEqual(out["FAILED_JOBS"], "e2e")
        self.assertIn("boom", out["FAILURE_DETAIL"])
        self.assertTrue(out["FAILURE_BY_JOB"].startswith("e2e=>[shard 2/6];boom"))

    def test_only_data_file(self):
        out = self.check({"data.txt": "FAIL: test_x\n"}, {"DATA": "failure"})
        self.assertEqual(out["FAILED_JOBS"], "data")
        self.assertIn("test_x", out["FAILURE_DETAIL"])
        self.assertEqual(out["FAILURE_BY_JOB"], "data=>FAIL: test_x;")

    def test_e2e_data_and_monitor(self):
        out = self.check({"e2e-1.txt": "e1\n", "e2e-3.txt": "e3\n", "data.txt": "d\n", "monitor.txt": "m\n"},
                         {"E2E": "failure", "DATA": "failure", "MONITOR": "failure"})
        self.assertEqual(out["FAILED_JOBS"], "data, monitor, e2e")
        self.assertEqual(out["FAILURE_BY_JOB"], "data=>d;@@monitor=>m;@@e2e=>e1;e3;")

    def test_a_red_gate_is_never_hidden(self):
        out = self.check({}, {"LINT": "cancelled"})
        self.assertEqual(out["FAILED_JOBS"], "lint (timed out)")
        out = self.check({}, {})
        self.assertEqual(out["FAILED_JOBS"], "(unknown)")


if __name__ == "__main__":
    unittest.main()
