"""CAS-1926: qa.sim.fixture sets the QA accounts' notify_prefs for the nightly and restores them afterwards."""
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from qa.sim import accounts, fixture  # noqa: E402

PROD = "https://ypccfyatejejslzlfrbf.supabase.co"


class FakeApi:
    """In-memory notify_prefs behind the two calls fixture.py makes."""
    def __init__(self, rows, users=None, fail_patch=False):
        self.users = users if users is not None else {accounts.email_for(k): "uid-" + k for k in accounts.ACCOUNTS}
        self.rows = rows
        self.fail_patch = fail_patch

    def find_users(self):
        return dict(self.users)

    def call(self, method, path, body=None, **kw):
        uid = path.split("user_id=eq.")[1].split("&")[0] if "user_id=eq." in path else None
        if method == "GET":
            return [dict(self.rows[uid], user_id=uid)] if uid in self.rows else []
        if method == "PATCH":
            if self.fail_patch:
                raise SystemExit("HTTP 500")
            self.rows[uid].update(body)
        elif method == "POST":
            self.rows[body["user_id"]] = {k: v for k, v in body.items() if k != "user_id"}
            self.rows[body["user_id"]].setdefault("excluded_moments", [])
        elif method == "DELETE":
            self.rows.pop(uid, None)
        return None


def silent(email="x"):
    return {"in_app": False, "email_on": False, "email_address": email, "excluded_moments": ["a"]}


class Fixture(unittest.TestCase):
    def test_prepare_turns_on_and_restore_puts_back(self):
        rows = {"uid-a": silent("a@x"), "uid-b": silent("b@x"), "uid-c": silent("c@x")}   # d has no row
        before = {k: dict(v) for k, v in rows.items()}
        api = FakeApi(rows)
        with tempfile.TemporaryDirectory() as d:
            state = os.path.join(d, "s.json")
            fixture.prepare(api, state)
            for uid in ("uid-a", "uid-b", "uid-c", "uid-d"):
                self.assertTrue(rows[uid]["in_app"] and rows[uid]["email_on"], uid)
            fixture.restore(api, state)
            self.assertEqual(rows, before)
            self.assertFalse(os.path.exists(state))

    def test_missing_account_is_a_clear_fixture_failure(self):
        api = FakeApi({}, users={accounts.email_for("a"): "uid-a"})
        with tempfile.TemporaryDirectory() as d, self.assertRaises(SystemExit) as cm:
            fixture.prepare(api, os.path.join(d, "s.json"))
        self.assertIn("QA account fixture not ready: notify_prefs", str(cm.exception.code))

    def test_write_failure_is_a_clear_fixture_failure(self):
        api = FakeApi({"uid-%s" % k: silent() for k in accounts.ACCOUNTS}, fail_patch=True)
        with tempfile.TemporaryDirectory() as d, self.assertRaises(SystemExit) as cm:
            fixture.prepare(api, os.path.join(d, "s.json"))
        self.assertIn("QA account fixture not ready: notify_prefs", str(cm.exception.code))

    def test_second_prepare_keeps_the_original_record(self):
        rows = {"uid-%s" % k: silent() for k in accounts.ACCOUNTS}
        before = {k: dict(v) for k, v in rows.items()}
        api = FakeApi(rows)
        with tempfile.TemporaryDirectory() as d:
            state = os.path.join(d, "s.json")
            fixture.prepare(api, state)
            fixture.prepare(api, state)
            fixture.restore(api, state)
            self.assertEqual(rows, before)

    def test_production_refused_before_any_network_call(self):
        with mock.patch("urllib.request.urlopen", side_effect=AssertionError("network")):
            with self.assertRaises(SystemExit) as cm:
                fixture.main(["prepare", "--state", "x"], {"SUPABASE_URL": PROD, "SUPABASE_SERVICE_ROLE_KEY": "k"})
        self.assertNotIn(cm.exception.code, (0, None))


if __name__ == "__main__":
    unittest.main()
