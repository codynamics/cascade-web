"""CAS-2002: qa.sim.ratings seeds a QA account's ratings for the nightly and restores them afterwards."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from qa.sim import accounts, ratings  # noqa: E402


class FakeApi:
    """In-memory user_films behind the three calls ratings.py makes."""
    def __init__(self, films, users=None, fail_post=False):
        self.users = users if users is not None else {accounts.email_for(k): "uid-" + k for k in accounts.ACCOUNTS}
        self.films = films   # {uid: [{"movie_id","status"}]}
        self.fail_post = fail_post
        self.calls = []

    def find_users(self):
        return dict(self.users)

    def call(self, method, path, body=None, **kw):
        self.calls.append((method, path))
        uid = path.split("user_id=eq.")[1].split("&")[0] if "user_id=eq." in path else None
        if method == "GET":
            return [dict(r, user_id=uid) for r in self.films.get(uid, [])]
        if method == "DELETE":
            self.films[uid] = []
        elif method == "POST":
            if self.fail_post:
                raise SystemExit("HTTP 500")
            for r in body:
                self.films.setdefault(r["user_id"], []).append({k: v for k, v in r.items() if k != "user_id"})
        return None


def fake_pick(count, skew):
    return {"rows": [{"movie_id": str(i), "status": "wow" if skew else "enjoyed"} for i in range(count)],
            "ratings": count, "pts": 6 if skew else None}


def keep(rows):
    return sorted((r["movie_id"], r["status"]) for r in rows)


class Ratings(unittest.TestCase):
    def test_prepare_seeds_and_restore_puts_back(self):
        mine = [{"movie_id": "900", "status": "disliked"}, {"movie_id": "901", "status": "liked"}]
        films = {"uid-a": list(mine), "uid-b": [{"movie_id": "5", "status": "wow"}]}
        api = FakeApi(films)
        with tempfile.TemporaryDirectory() as d:
            state = os.path.join(d, "s.json")
            ratings.prepare(api, state, "a", pick=fake_pick)
            self.assertEqual(len(films["uid-a"]), 10)
            self.assertEqual({r["status"] for r in films["uid-a"]}, {"wow"})
            self.assertEqual(films["uid-b"], [{"movie_id": "5", "status": "wow"}])   # another account is never touched
            ratings.restore(api, state)
            self.assertEqual(keep(films["uid-a"]), keep(mine))
            self.assertFalse(os.path.exists(state))

    def test_neutral_option_is_passed_to_the_picker(self):
        films = {}
        with tempfile.TemporaryDirectory() as d:
            ratings.prepare(FakeApi(films), os.path.join(d, "s.json"), "c", count=12, skew=False, pick=fake_pick)
        self.assertEqual(len(films["uid-c"]), 12)
        self.assertEqual({r["status"] for r in films["uid-c"]}, {"enjoyed"})

    def test_only_qa_accounts_a_to_d(self):
        api = FakeApi({}, users={"lee+c1@codynamics.com.au": "uid-c1"})
        for key in ("c1", "lee+c1", "e", ""):
            with tempfile.TemporaryDirectory() as d, self.assertRaises(SystemExit) as cm:
                ratings.prepare(api, os.path.join(d, "s.json"), key, pick=fake_pick)
            self.assertIn("REFUSING", str(cm.exception.code))
        self.assertEqual(api.calls, [])   # refused before any call

    def test_production_is_refused_before_any_network_call(self):
        with tempfile.TemporaryDirectory() as d, self.assertRaises(SystemExit) as cm:
            ratings.main(["prepare", "--state", os.path.join(d, "s.json")],
                         env={"SUPABASE_URL": "https://ypccfyatejejslzlfrbf.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "k"})
        self.assertIn("PRODUCTION", str(cm.exception.code))

    def test_missing_account_is_a_clear_fixture_failure(self):
        with tempfile.TemporaryDirectory() as d, self.assertRaises(SystemExit) as cm:
            ratings.prepare(FakeApi({}, users={}), os.path.join(d, "s.json"), "a", pick=fake_pick)
        self.assertIn("QA ratings fixture not ready", str(cm.exception.code))

    def test_write_failure_leaves_a_restorable_record(self):
        mine = [{"movie_id": "900", "status": "liked"}]
        films = {"uid-a": list(mine)}
        api = FakeApi(films, fail_post=True)
        with tempfile.TemporaryDirectory() as d:
            state = os.path.join(d, "s.json")
            with self.assertRaises(SystemExit) as cm:
                ratings.prepare(api, state, "a", pick=fake_pick)
            self.assertIn("QA ratings fixture not ready", str(cm.exception.code))
            api.fail_post = False
            ratings.restore(api, state)
            self.assertEqual(keep(films["uid-a"]), keep(mine))

    def test_second_prepare_keeps_the_original_record(self):
        mine = [{"movie_id": "900", "status": "liked"}]
        films = {"uid-a": list(mine)}
        api = FakeApi(films)
        with tempfile.TemporaryDirectory() as d:
            state = os.path.join(d, "s.json")
            ratings.prepare(api, state, "a", pick=fake_pick)
            ratings.prepare(api, state, "a", pick=fake_pick)
            ratings.restore(api, state)
            self.assertEqual(keep(films["uid-a"]), keep(mine))

    def test_the_real_engine_picks_skewed_and_neutral_ratings(self):
        skew, flat = ratings.pick_rows(10, True), ratings.pick_rows(10, False)
        self.assertEqual((skew["ratings"], flat["ratings"]), (10, 10))
        self.assertGreaterEqual(abs(skew["pts"]), 5)
        self.assertTrue(flat["pts"] is None or abs(flat["pts"]) < 5)


if __name__ == "__main__":
    unittest.main()
