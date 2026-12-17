"""CAS-2242: the on-failure step works out which ticket owns each failing test."""
import io, os, sys, unittest
from contextlib import redirect_stdout
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "ci"))
for k, v in (("RANGE_FROM", "x"), ("RUN_URL", "u"), ("JIRA_BASE_URL", "https://x.invalid"),
             ("JIRA_EMAIL", "a@b.c"), ("JIRA_API_TOKEN", "t")):
    os.environ.setdefault(k, v)
import jira_common as jc
import mark_qa_failed as mqf

E2E_2234 = "e2e=>[shard 2/6];  1) [chromium] › tests/e2e/CAS-2234.spec.mjs:12:5 › tip fits;"
E2E_2237 = "e2e=>[shard 1/6];  1) [chromium] › tests/e2e/CAS-2237.spec.mjs:9:3 › walks screens;"


class OwnerParseTests(unittest.TestCase):
    def test_key_read_from_spec_name(self):
        self.assertEqual(jc.failing_test_owners(E2E_2234), {"e2e": ["CAS-2234"]})

    def test_two_jobs_and_two_keys(self):
        d = jc.failing_test_owners(E2E_2234 + "@@engine=>[x];not ok 3 - CAS-2243 adj;not ok 4 - CAS-2234 again;")
        self.assertEqual(d, {"e2e": ["CAS-2234"], "engine": ["CAS-2243", "CAS-2234"]})

    def test_no_readable_key(self):
        self.assertEqual(jc.failing_test_owners("lint=>ruff failed: E501;"), {"lint": []})
        self.assertEqual(jc.failing_test_owners(""), {})


class AttributeAndMainTests(unittest.TestCase):
    def _main(self, by_job, failed, pushed, statuses):
        """Run main(); returns (comments {key: body}, transitions [keys])."""
        comments, moved = {}, []

        def fake_api(method, path, body=None):
            if method == "POST" and path.endswith("/comment"):
                comments[path.split("/")[-2]] = body["body"]
            return 201, {}

        def fake_status(key):
            return statuses.get(key)

        with mock.patch.object(mqf, "BY_JOB", by_job), mock.patch.object(mqf, "FAILED_JOBS", failed), \
             mock.patch.object(mqf, "shipped_keys", return_value=pushed), \
             mock.patch.object(mqf, "skip_done", side_effect=lambda ks: ks), \
             mock.patch.object(mqf, "status_of", side_effect=fake_status), \
             mock.patch.object(mqf, "api", side_effect=fake_api), \
             mock.patch.object(mqf, "transition_by_name", side_effect=lambda k, s: moved.append(k) or True), \
             redirect_stdout(io.StringIO()):
            mqf.main()
        return comments, moved

    def test_other_ticket_in_qa_running_is_requeued_and_pushed_ticket_told(self):
        c, moved = self._main(E2E_2234, "e2e", ["CAS-2237"], {"CAS-2234": "qa running"})
        self.assertEqual(sorted(moved), ["CAS-2234", "CAS-2237"])
        self.assertIn("a test that belongs to this ticket", c["CAS-2234"])
        self.assertIn("u", c["CAS-2234"])
        self.assertIn("CAS-2234 owns the failing test", c["CAS-2237"])
        self.assertIn("not from this ticket's own diff", c["CAS-2237"])

    def test_other_ticket_on_staging_is_not_moved(self):
        c, moved = self._main(E2E_2234, "e2e", ["CAS-2237"], {"CAS-2234": "on staging"})
        self.assertEqual(moved, ["CAS-2237"])
        self.assertNotIn("CAS-2234", c)
        self.assertIn("it is on staging, so it was not moved", c["CAS-2237"])

    def test_done_owner_is_not_moved(self):
        c, moved = self._main(E2E_2234, "e2e", ["CAS-2237"], {"CAS-2234": "done"})
        self.assertEqual(moved, ["CAS-2237"])

    def test_pushed_ticket_owns_the_test(self):
        c, moved = self._main(E2E_2237, "e2e", ["CAS-2237"], {})
        self.assertEqual(moved, ["CAS-2237"])
        self.assertNotIn("Failing test owner", c["CAS-2237"])

    def test_mix_is_not_called_explained(self):
        by_job = E2E_2234 + "@@engine=>not ok 1 - CAS-2237 own;"
        c, moved = self._main(by_job, "e2e, engine", ["CAS-2237"], {"CAS-2234": "qa running"})
        self.assertEqual(sorted(moved), ["CAS-2234", "CAS-2237"])
        self.assertIn("CAS-2234 owns the failing test", c["CAS-2237"])
        self.assertNotIn("not from this ticket's own diff", c["CAS-2237"])

    def test_failed_job_without_detail_is_not_explained(self):
        c, moved = self._main(E2E_2234, "e2e, lint", ["CAS-2237"], {"CAS-2234": "qa running"})
        self.assertNotIn("not from this ticket's own diff", c["CAS-2237"])

    def test_no_readable_key_behaves_as_before(self):
        c, moved = self._main("lint=>E501;", "lint", ["CAS-2237"], {})
        self.assertEqual(moved, ["CAS-2237"])
        self.assertNotIn("Failing test owner", c["CAS-2237"])

    def test_no_pushed_keys_but_owner_in_qa_running(self):
        c, moved = self._main(E2E_2234, "e2e", [], {"CAS-2234": "qa running"})
        self.assertEqual(moved, ["CAS-2234"])


if __name__ == "__main__":
    unittest.main()
