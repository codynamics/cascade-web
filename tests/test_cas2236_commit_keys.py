"""CAS-2236: only the key(s) a commit is for count; Done tickets are never moved."""
import io, os, sys, unittest
from contextlib import redirect_stdout
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "ci"))
for k, v in (("RANGE_FROM", "x"), ("RUN_URL", "u"), ("JIRA_BASE_URL", "https://x.invalid"),
             ("JIRA_EMAIL", "a@b.c"), ("JIRA_API_TOKEN", "t")):
    os.environ.setdefault(k, v)
import jira_common as jc
import mark_on_staging as mos
import mark_qa_failed as mqf


class CommitKeyTests(unittest.TestCase):
    def test_mention_later_in_line_does_not_count(self):
        s = "CAS-2225: MEMB-017 written - CAS-1945 pointer dropped"
        self.assertEqual(jc.commit_keys(s), ["CAS-2225"])

    def test_two_leading_keys_both_count(self):
        self.assertEqual(jc.commit_keys("CAS-10, CAS-11: both fixed"), ["CAS-10", "CAS-11"])
        self.assertEqual(jc.commit_keys("CAS-10 & CAS-11: both"), ["CAS-10", "CAS-11"])

    def test_worker_formats_still_work(self):
        for s in ("CAS-2101 (step 1d, fix NOT yet in): run 1 (at abc) hung",
                  "CAS-1708 (stage 2: D, E; C planned): cases",
                  "CAS-1247 9th requeue fix: drop render()"):
            self.assertEqual(len(jc.commit_keys(s)), 1, s)

    def test_non_ticket_lines_give_nothing(self):
        for s in ("Daily refresh 2026-12-16", "Rebuild: restamp after rebasing CAS-1376 onto staging",
                  "Merge origin/staging into staging (CAS-975 hourly report)"):
            self.assertEqual(jc.commit_keys(s), [], s)

    def test_shipped_keys_uses_leading_keys(self):
        with mock.patch.object(jc.subprocess, "check_output",
                               return_value="CAS-2225: x - CAS-1945 pointer dropped\nCAS-3, CAS-4: y\n"):
            self.assertEqual(jc.shipped_keys("a", "b"), ["CAS-3", "CAS-4", "CAS-2225"])


class DoneSkipTests(unittest.TestCase):
    def _status(self, name):
        return lambda m, p, b=None: (200, {"fields": {"status": {"name": name}}})

    def test_is_done(self):
        with mock.patch.object(jc, "api", self._status("Done")):
            self.assertTrue(jc.is_done("CAS-1"))
        with mock.patch.object(jc, "api", self._status("QA Running")):
            self.assertFalse(jc.is_done("CAS-1"))

    def _run(self, mod):
        calls = []
        with mock.patch.object(mod, "shipped_keys", return_value=["CAS-1945"]), \
             mock.patch.object(jc, "api", self._status("Done")), \
             mock.patch.object(mod, "transition_by_name", side_effect=lambda *a: calls.append(a)), \
             mock.patch.object(mod, "api", side_effect=lambda *a, **k: calls.append(a), create=True), \
             mock.patch.object(mod, "compute_range_from", return_value="a", create=True), \
             redirect_stdout(io.StringIO()):
            mod.main()
        return calls

    def test_mark_on_staging_skips_done(self):
        self.assertEqual(self._run(mos), [])

    def test_mark_qa_failed_skips_done(self):
        self.assertEqual(self._run(mqf), [])


if __name__ == "__main__":
    unittest.main()
