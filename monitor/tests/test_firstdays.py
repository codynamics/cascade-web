"""CAS-1555: the first-ten-days simulator, against an in-memory store with a fake clock (no network).

Days 0 to 10 for the QA accounts built by the app's own engine (monitor/tests/_journey_env.py), the real find / push /
email phases, and the app's own tutBannerDecide from the built index.html (node on PATH). The catch-up picks come
from the engine's shim in production; here they are fixed film ids from the committed catalogue slice.

Run:  python -m unittest monitor.tests.test_firstdays   (from the repo root)
"""
import contextlib
import datetime as dt
import io
import json
import os
import shutil
import tempfile
import unittest
from unittest import mock

from monitor import firstdays
from monitor.tests._journey_env import build_store, fixture_catalogue
from qa.sim import age_account

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
CATALOGUE = fixture_catalogue()
PICKS = [str(m["tmdb_id"]) for m in CATALOGUE[:3]]


def fake_picks(users):
    return {u["userId"]: {"cinema": PICKS[:1], "coming": PICKS[1:2], "streaming": PICKS[2:3]} for u in users}


def stub_banner(cases):
    """Stand-in for the node shim in the tests that are not about the banner (it costs a node start per day)."""
    return [True for _ in cases]  # CAS-1702: banners show from day one, so every day is eligible


def run(keys=("a",), expectations_dir=firstdays.FIRSTDAYS_DIR, set_hook=None, banner_fn=stub_banner, seed_ratings=None, day_limit=firstdays.DAY_LIMIT_S):
    store, accounts = build_store()
    accounts = {k: accounts[k] for k in keys}
    original = {uid: "2026-11-01T00:00:00+00:00" for uid in store.fetch_notify_prefs()}
    store._user_created.update(original)
    lines = []
    seen_set = []

    def set_created_at(uid, iso):
        seen_set.append((uid, iso))
        if set_hook:
            set_hook(uid, iso)
        store.set_user_created_at(uid, iso)

    with mock.patch("monitor.catchup.compute_catchup_picks", side_effect=fake_picks), \
         mock.patch("monitor.__main__.compute_scores", return_value={}):
        rc = firstdays.run_firstdays(store, accounts, CATALOGUE, set_created_at, out=lines.append,
                                     clock=lambda: NOW, expectations_dir=expectations_dir,
                                     banner_fn=banner_fn, seed_ratings=seed_ratings, day_limit=day_limit)
    return rc, lines, store, accounts, original, seen_set


class FirstTenDays(unittest.TestCase):
    def test_days_0_to_10_pass_and_the_catchup_arrives_exactly_once(self):
        rc, lines, store, accounts, _, _ = run(("a", "b"), banner_fn=firstdays.app_banner)
        text = "\n".join(lines)
        self.assertEqual(rc, 0, text)
        self.assertNotIn("FAIL", text)
        for k in ("a", "b"):
            days = [ln for ln in lines if f"account={k} " in ln]
            self.assertEqual(len(days), 11, text)
            self.assertEqual([int(ln.split("day=")[1].split()[0]) for ln in days], list(range(11)))
            arrivals = [ln for ln in days if "catchup=arrives" in ln]   # CAS-2026: the recap is a batch of its own too
            self.assertEqual(len(arrivals), 1, text)
            self.assertIn("day=1 ", arrivals[0])
            self.assertIn("catchup_films=3", arrivals[0])
        # ... and the run leaves nothing behind
        self.assertEqual(store.fetch_alert_batches(accounts["a"]), [])

    def test_banner_comes_from_the_apps_own_function(self):
        _, lines, *_ = run(banner_fn=firstdays.app_banner)
        banner = {int(ln.split("day=")[1].split()[0]): ln.endswith("banner=True") for ln in lines}
        # CAS-1702: banners show from day one, so day 0 is eligible too
        self.assertTrue(all(banner[d] for d in range(0, 11)), banner)

    def test_each_day_moves_created_at_back(self):
        _, _, _, accounts, _, seen = run()
        ages = [(NOW - dt.datetime.fromisoformat(iso)).total_seconds() / 86400 for _, iso in seen[:11]]
        self.assertEqual(ages, [0.0] + [d - 0.5 for d in range(1, 11)])

    def test_an_expectation_that_does_not_hold_is_a_fail(self):
        tmp = tempfile.mkdtemp()
        try:
            spec = json.loads(open(os.path.join(firstdays.FIRSTDAYS_DIR, "a.json"), encoding="utf-8").read())
            spec["days"]["1"]["catchup"] = "none"
            open(os.path.join(tmp, "a.json"), "w", encoding="utf-8").write(json.dumps(spec))
            rc, lines, *_ = run(expectations_dir=tmp)
        finally:
            shutil.rmtree(tmp)
        self.assertEqual(rc, 1)
        self.assertTrue(any(ln.startswith("FAIL") and "day=1 " in ln for ln in lines))

    def test_a_second_catchup_would_be_caught(self):
        obs = {"new_rows": 3, "new_batches": 1, "new_catchup_batches": 1, "total_catchup_batches": 2,
               "catchup_rows": 3, "pushes": 0, "mails": 0, "banner": True}
        self.assertTrue(firstdays.check_day({"catchup": "arrives", "banner": True}, obs))


class RecapDay(unittest.TestCase):
    """CAS-1567: the simulator expects exactly one recap batch + email, and no push, on the recap day."""
    OBS = {"new_rows": 3, "new_batches": 1, "new_catchup_batches": 0, "total_catchup_batches": 1, "catchup_rows": 0,
           "recap_due": True, "new_recap_batches": 1, "recap_rows": 3, "pushes": 0, "mails": 1, "banner": True}

    def test_a_recap_day_passes(self):
        self.assertEqual(firstdays.check_day({"catchup": "none", "banner": True}, self.OBS), [])

    def test_a_missing_or_pushed_or_doubled_recap_is_caught(self):
        for change in ({"new_recap_batches": 0}, {"new_recap_batches": 2}, {"pushes": 1}, {"mails": 0},
                       {"new_rows": 4}):
            with self.subTest(change=change):
                self.assertTrue(firstdays.check_day({"catchup": "none", "banner": True}, dict(self.OBS, **change)))

    def test_an_ordinary_day_still_expects_nothing(self):
        obs = dict(self.OBS, recap_due=False, new_recap_batches=0, recap_rows=0, mails=0)
        self.assertTrue(firstdays.check_day({"catchup": "none", "banner": True}, obs))


class RestoresCreatedAt(unittest.TestCase):
    def test_restored_after_a_pass(self):
        rc, _, store, accounts, original, _ = run()
        self.assertEqual(rc, 0)
        self.assertEqual(store.fetch_user_created_at()[accounts["a"]], original[accounts["a"]])

    def test_restored_after_a_fail(self):
        tmp = tempfile.mkdtemp()
        try:
            spec = json.loads(open(os.path.join(firstdays.FIRSTDAYS_DIR, "a.json"), encoding="utf-8").read())
            spec["days"]["5"]["catchup"] = "arrives"   # never true: day 5 is a FAIL
            open(os.path.join(tmp, "a.json"), "w", encoding="utf-8").write(json.dumps(spec))
            rc, lines, store, accounts, original, _ = run(expectations_dir=tmp)
        finally:
            shutil.rmtree(tmp)
        self.assertEqual(rc, 1, "\n".join(lines))
        self.assertEqual(store.fetch_user_created_at()[accounts["a"]], original[accounts["a"]])

    def test_restored_after_an_error_mid_run(self):
        store, accounts = build_store()
        accounts = {"a": accounts["a"]}
        original = "2026-11-01T00:00:00+00:00"
        store._user_created[accounts["a"]] = original
        with mock.patch("monitor.firstdays._run_engine_find", side_effect=RuntimeError("boom")), \
                self.assertRaises(RuntimeError):
            firstdays.run_firstdays(store, accounts, CATALOGUE, store.set_user_created_at, out=lambda s: None,
                                    clock=lambda: NOW)
        self.assertEqual(store.fetch_user_created_at()[accounts["a"]], original)


class AgeAccountGuard(unittest.TestCase):
    PROD = "postgresql://postgres:x@db.ypccfyatejejslzlfrbf.supabase.co:5432/postgres"
    UID = "00000000-0000-4000-8000-000000000001"

    def test_refuses_a_production_url_before_any_write(self):
        run_sql = mock.Mock()
        with mock.patch("subprocess.run") as sp, self.assertRaises(SystemExit) as cm:
            age_account.age(self.PROD, self.UID, 3, now=NOW, run=run_sql)
        self.assertIn("PRODUCTION", str(cm.exception))
        run_sql.assert_not_called()
        sp.assert_not_called()
        with mock.patch("subprocess.run") as sp, self.assertRaises(SystemExit):
            age_account.main(["--user", self.UID, "--days", "3"], env={"SUPABASE_DB_URL": self.PROD}, run=run_sql)
        run_sql.assert_not_called()
        sp.assert_not_called()

    def test_refuses_a_missing_url(self):
        run_sql = mock.Mock()
        with self.assertRaises(SystemExit):
            age_account.age("", self.UID, 3, now=NOW, run=run_sql)
        run_sql.assert_not_called()

    def test_staging_writes_now_minus_days(self):
        sql = []
        out = age_account.age("postgresql://x@db.stagingref.supabase.co/postgres", self.UID, 2.5, now=NOW, run=sql.append)
        self.assertEqual(len(sql), 1)
        self.assertIn(self.UID, sql[0])
        self.assertEqual(dt.datetime.fromisoformat(out), NOW - dt.timedelta(days=2.5))

    def test_a_non_uuid_user_never_reaches_the_sql(self):
        run_sql = mock.Mock()
        with self.assertRaises(SystemExit):
            age_account.set_created_at("postgresql://x@stagingref/db", "1'; drop table x; --", NOW.isoformat(), run=run_sql)
        run_sql.assert_not_called()


if __name__ == "__main__":
    unittest.main()


class TasteLineDay(unittest.TestCase):
    """CAS-1592: the simulator expects no taste line unless a day's expectation says `"taste_line": true`."""
    OBS = {"new_rows": 0, "new_batches": 0, "new_catchup_batches": 0, "total_catchup_batches": 0, "catchup_rows": 0,
           "pushes": 0, "mails": 0, "banner": True, "taste_lines": 0}

    def test_no_line_expected_no_line_seen_passes(self):
        self.assertEqual(firstdays.check_day({"catchup": "none", "banner": True}, self.OBS), [])

    def test_an_unexpected_line_is_a_fail(self):
        self.assertTrue(firstdays.check_day({"catchup": "none", "banner": True}, dict(self.OBS, taste_lines=1)))

    def test_an_expected_line_that_is_missing_is_a_fail_and_present_passes(self):
        exp = {"catchup": "none", "banner": True, "taste_line": True}
        self.assertTrue(firstdays.check_day(exp, self.OBS))
        self.assertEqual(firstdays.check_day(exp, dict(self.OBS, taste_lines=1)), [])

    def test_send_mode_does_not_check_it(self):
        self.assertEqual(firstdays.check_day({"catchup": "none", "banner": True}, dict(self.OBS, taste_lines=None)), [])


class SeededRatingsRun(unittest.TestCase):
    """CAS-2002 / FIRSTDAYS-016: account a is seeded with 10 skewed ratings by day 6; the first email after that carries
    the taste line once and no later one does. Real engine for the picks and the line; in-memory store."""

    def hook(self, skew, calls):
        from qa.sim import ratings
        picked = ratings.pick_rows(10, skew)

        def seed(key, uid, cfg):
            calls.append(("seed", key, cfg["by_day"]))
            self.store.fetch_user_films   # the in-memory store the run reads from
            self.store._user_films.extend({"user_id": uid, "movie_id": r["movie_id"], "status": r["status"]}
                                          for r in picked["rows"])
            return lambda: (calls.append(("restore", key)),
                            self.store._user_films.__setitem__(slice(None), []))
        return seed

    def run_with(self, skew):
        calls = []
        store, accounts = build_store()
        self.store = store
        original = {uid: "2026-11-01T00:00:00+00:00" for uid in store.fetch_notify_prefs()}
        store._user_created.update(original)
        lines = []
        with mock.patch("monitor.catchup.compute_catchup_picks", side_effect=fake_picks),              mock.patch("monitor.__main__.compute_scores", return_value={}):
            rc = firstdays.run_firstdays(store, {"a": accounts["a"]}, CATALOGUE, lambda u, i: store.set_user_created_at(u, i),
                                         out=lines.append, clock=lambda: NOW, banner_fn=stub_banner,
                                         seed_ratings=self.hook(skew, calls))
        return rc, chr(10).join(lines), calls

    def test_skewed_ratings_give_the_line_once_on_the_first_email_after_day_6(self):
        rc, text, calls = self.run_with(True)
        self.assertEqual(rc, 0, text)
        self.assertEqual(calls, [("seed", "a", 6), ("restore", "a")])

    def test_neutral_ratings_would_fail_because_no_line_arrived(self):
        rc, text, calls = self.run_with(False)
        self.assertEqual(rc, 1, text)
        self.assertIn("expected 1 taste line(s) in the email, got 0", text)
        self.assertIn(("restore", "a"), calls)   # restored after a FAIL too

    def test_without_the_fixture_hook_the_seeding_is_skipped_and_said_so(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc, lines, *_ = run(("a",))
        self.assertEqual(rc, 0, chr(10).join(lines))
        self.assertIn("SKIP firstdays seed_ratings for a on day 6", buf.getvalue())


class StalledDay(unittest.TestCase):
    """CAS-2140: a day that hangs fails by its day number and the accounts are still restored."""

    def test_a_stalled_day_fails_with_its_number_and_restores_created_at(self):
        from monitor.firstdays import DayStalled

        # CAS-2408: no wall-clock budget (day_limit=0 turns the SIGALRM watchdog off), so a slow runner can never trip
        # it on the wrong day. The injected day-3 hang raises the same DayStalled the watchdog would, on day 3 only.
        def banner(cases):
            if cases and int(cases[0]["now"]) - int(__import__("datetime").datetime.fromisoformat(cases[0]["createdAt"]).timestamp() * 1000) == 3 * 86400000:
                raise DayStalled("day 3 still running after 1s")   # day 3 hangs
            return [True for _ in cases]

        rc, lines, store, accounts, original, _ = run(("a",), banner_fn=banner, day_limit=0)
        text = chr(10).join(lines)
        self.assertEqual(rc, 1, text)
        self.assertIn("FAIL firstdays day=3 account=all stalled", text)
        self.assertNotIn("day=4", text)
        self.assertEqual(store.fetch_user_created_at()[accounts["a"]], original[accounts["a"]])
