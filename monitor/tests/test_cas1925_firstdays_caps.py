"""CAS-1925 (FIRSTDAYS-009, the email/push half): across days 0-10 for accounts a-d, no account gets more than one
email or one push on any day. Runs the first-days simulator against the in-memory store (no network)."""
import re
import unittest

from monitor.tests.test_firstdays import run
from monitor import firstdays


class OneEmailOnePushADay(unittest.TestCase):
    def test_no_account_gets_more_than_one_email_or_push_on_any_day(self):
        rc, lines, _, _, _, _ = run(("a", "b", "c", "d"), banner_fn=firstdays.app_banner)
        text = "\n".join(lines)
        self.assertEqual(rc, 0, text)
        days = [ln for ln in lines if " firstdays account=" in ln or ln.startswith(("PASS firstdays", "FAIL firstdays"))]
        self.assertEqual(len(days), 44, text)
        for ln in days:
            push, mail = (int(re.search(rf"{k}=(\d+)", ln).group(1)) for k in ("push", "email"))
            self.assertLessEqual(push, 1, ln)
            self.assertLessEqual(mail, 1, ln)
