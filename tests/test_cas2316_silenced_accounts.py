"""CAS-2316: the nightly fails, naming the accounts, when a lee+ staging account has both alert channels off."""
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, ROOT)
import staging_alerts_check as c  # noqa: E402
from qa.sim import fixture  # noqa: E402

PROD = "https://ypccfyatejejslzlfrbf.supabase.co"


def pref(email, i, e):
    return {"user_id": "u-" + email, "email_address": email, "in_app": i, "email_on": e}


class Silenced(unittest.TestCase):
    def test_fails_and_names_a_silenced_account(self):
        ok, why = c.silenced_ok([pref("lee+s1@codynamics.com.au", False, False)], {})
        self.assertFalse(ok)
        self.assertIn("lee+s1@codynamics.com.au", why)

    def test_passes_when_none_silenced(self):
        self.assertTrue(c.silenced_ok([pref("lee+s1@codynamics.com.au", True, False)], {})[0])
        self.assertTrue(c.silenced_ok([], {})[0])

    def test_passes_for_a_listed_account(self):
        allowed = {"lee+s1@codynamics.com.au": "kept off on purpose"}
        self.assertTrue(c.silenced_ok([pref("lee+s1@codynamics.com.au", False, False)], allowed)[0])

    def test_shipped_allowlist_entries_have_reasons(self):
        for email, reason in c.load_allowlist().items():
            self.assertTrue(str(reason).strip(), email)

    def test_production_refused_for_prepare_which_runs_the_repair(self):
        with mock.patch("urllib.request.urlopen", side_effect=AssertionError("network")):
            with self.assertRaises(SystemExit) as cm:
                fixture.main(["prepare", "--state", "x"], {"SUPABASE_URL": PROD, "SUPABASE_SERVICE_ROLE_KEY": "k"})
        self.assertNotIn(cm.exception.code, (0, None))


if __name__ == "__main__":
    unittest.main()
