"""CAS-1911: qa.sim.advance_day - refusals, created_at rule, scoped phases, no cleanup (fake runners, no network)."""
import datetime as dt
import unittest

from qa.sim import advance_day

UID = "11111111-2222-3333-4444-555555555555"
NOW = dt.datetime(2026, 12, 3, 10, 0, tzinfo=dt.timezone.utc)
STAGING = {"SUPABASE_DB_URL": "postgresql://x@db.stagingref.supabase.co/postgres",
           "SUPABASE_URL": "https://stagingref.supabase.co", "RESEND_API_KEY": "k"}
PROD_DB = dict(STAGING, SUPABASE_DB_URL="postgresql://x@db.ypccfyatejejslzlfrbf.supabase.co/postgres")
PROD_URL = dict(STAGING, SUPABASE_URL="https://ypccfyatejejslzlfrbf.supabase.co")


class Fakes:
    def __init__(self, found=UID, created=None):
        self.writes, self.queries, self.cmds, self.envs = [], [], [], []
        self.found = found
        self.created = created        # CAS-2017: the account's current auth.users.created_at (psql text)

    def query(self, sql):
        self.queries.append(sql)
        if "created_at from auth.users" in sql:
            return (self.created or "") + "\n"
        return (self.found + "\n") if self.found else ""

    def write(self, sql):
        self.writes.append(sql)

    def monitor(self, cmd, env):
        self.cmds.append(cmd)
        self.envs.append(env)
        return ""

    def go(self, env=STAGING, email="lee+c30@codynamics.com.au", day=3, send=False, user=None):
        return advance_day.advance(email=None if user else email, user=user, day=day, send=send, env=env, now=NOW,
                                   query=self.query, write=self.write, monitor=self.monitor, out=lambda *_: None)


class AdvanceDay(unittest.TestCase):
    def assertNothingRan(self, f):
        self.assertEqual(f.writes, [])
        self.assertEqual(f.cmds, [])

    def test_production_db_refused_before_any_write(self):
        for env in (PROD_DB, PROD_URL, dict(STAGING, SUPABASE_DB_URL=""), dict(STAGING, SUPABASE_URL="")):
            f = Fakes()
            with self.assertRaises(SystemExit):
                f.go(env=env)
            self.assertNothingRan(f)
            self.assertEqual(f.queries, [])

    def test_lee_c1_refused(self):
        f = Fakes()
        with self.assertRaises(SystemExit):
            f.go(email="lee+c1@codynamics.com.au")
        self.assertNothingRan(f)

    def test_non_lee_plus_refused(self):
        for e in ("lee@codynamics.com.au", "someone+x@codynamics.com.au", "lee+a@example.com", "lee+a@codynamics.com.au.evil.com"):
            f = Fakes()
            with self.assertRaises(SystemExit):
                f.go(email=e)
            self.assertNothingRan(f)

    def test_unresolvable_account_refused(self):
        f = Fakes(found="")
        with self.assertRaises(SystemExit):
            f.go()
        self.assertNothingRan(f)

    def test_day_n_created_at(self):
        f = Fakes()
        f.go(day=3)
        self.assertEqual(len(f.writes), 1)
        want = (NOW - dt.timedelta(days=2.5)).isoformat()
        self.assertIn("created_at = '%s'" % want, f.writes[0])
        self.assertIn(UID, f.writes[0])
        f = Fakes()
        f.go(day=0)
        self.assertIn("created_at = '%s'" % NOW.isoformat(), f.writes[0])

    def test_every_phase_scoped_to_the_user(self):
        f = Fakes()
        f.go()
        self.assertEqual([c[c.index("--phase") + 1] for c in f.cmds], ["find", "push", "email"])
        for c in f.cmds:
            self.assertEqual(c[c.index("--target-user") + 1], UID)
        self.assertTrue(all(e["CASCADE_ENV"] == "staging" for e in f.envs))

    def test_send_flag_controls_resend_key(self):
        f = Fakes()
        f.go(send=False)
        self.assertTrue(all("RESEND_API_KEY" not in e for e in f.envs))
        f = Fakes()
        f.go(send=True)
        self.assertTrue(all(e.get("RESEND_API_KEY") == "k" for e in f.envs))

    def test_no_cleanup(self):
        f = Fakes()
        f.go()
        sql = " ".join(f.writes + f.queries).lower()
        for bad in ("delete", "purge", "truncate", "drop"):
            self.assertNotIn(bad, sql)
        self.assertEqual(len(f.writes), 1)   # only the created_at update (no history to shift: no prior age)

    def test_restore(self):
        f = Fakes()
        advance_day.restore("lee+c30@codynamics.com.au", "2026-12-01T00:00:00+00:00", env=STAGING,
                            query=f.query, write=f.write)
        self.assertEqual(len(f.writes), 1)
        self.assertIn("2026-12-01T00:00:00+00:00", f.writes[0])
        with self.assertRaises(SystemExit):
            advance_day.restore("lee+c30@codynamics.com.au", "2026-12-01T00:00:00+00:00", env=PROD_DB,
                                query=f.query, write=f.write)

    # ---- CAS-2017: earlier alerts move with the account's age ----
    def day1(self):
        return (NOW - dt.timedelta(days=0.5)).isoformat()          # an account at day 1

    def test_day1_to_day3_shifts_history_back_two_days(self):
        f = Fakes(created=self.day1())
        f.go(day=3)
        notif = [w for w in f.writes if w.startswith("update public.notifications")]
        batch = [w for w in f.writes if w.startswith("update public.alert_batches")]
        self.assertEqual(len(notif), 1)
        for c in ("found_at", "read_at", "pushed_at", "emailed_at", "answered_at"):
            self.assertIn("%s = %s - interval '172800 seconds'" % (c, c), notif[0])
        for c in ("created_at", "pushed_at", "emailed_at"):
            self.assertIn("%s = %s - interval '172800 seconds'" % (c, c), batch[0])
        self.assertIn("sydney_date = sydney_date - 36502", " ".join(batch))
        self.assertTrue(all("user_id = '%s'" % UID in w for w in notif + batch))   # only this account
        self.assertEqual(len(f.writes), len(notif) + len(batch) + 1)
        self.assertIn("update auth.users", f.writes[-1])                    # created_at written after the shift

    def test_history_shift_runs_before_any_monitor_phase(self):
        f = Fakes(created=self.day1())
        f.go(day=3)
        self.assertEqual(len(f.cmds), 3)
        self.assertTrue(f.writes[0].startswith("update public.notifications"))

    def test_restore_moves_history_forward_by_the_same_rule(self):
        f = Fakes(created=(NOW - dt.timedelta(days=2.5)).isoformat())
        advance_day.restore("lee+c30@codynamics.com.au", (NOW - dt.timedelta(days=0.5)).isoformat(), env=STAGING,
                            query=f.query, write=f.write)
        notif = [w for w in f.writes if w.startswith("update public.notifications")]
        self.assertIn("found_at = found_at + interval '172800 seconds'", notif[0])
        self.assertIn("sydney_date = sydney_date - 36498", " ".join(f.writes))
        self.assertIn("update auth.users", f.writes[-1])

    def test_no_age_change_shifts_nothing(self):
        f = Fakes(created=(NOW - dt.timedelta(days=2.5)).isoformat())
        f.go(day=3)
        self.assertEqual(len(f.writes), 1)

    def test_refusals_write_no_history(self):
        for kw in ({"env": PROD_DB}, {"env": PROD_URL}, {"email": "lee+c1@codynamics.com.au"}):
            f = Fakes(created=self.day1())
            with self.assertRaises(SystemExit):
                f.go(**kw)
            self.assertEqual(f.writes, [])
        f = Fakes(created=self.day1())
        with self.assertRaises(SystemExit):
            advance_day.restore("lee+c1@codynamics.com.au", "2026-12-01T00:00:00+00:00", env=STAGING,
                                query=f.query, write=f.write)
        self.assertEqual(f.writes, [])

    def test_user_flag_still_requires_lee_plus_email(self):
        f = Fakes(found="lee@codynamics.com.au")
        with self.assertRaises(SystemExit):
            f.go(user=UID)
        self.assertNothingRan(f)


if __name__ == "__main__":
    unittest.main()
