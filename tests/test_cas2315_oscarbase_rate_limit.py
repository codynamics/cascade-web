"""CAS-2315 - the nightly OscarBase awards pass waits out a 429, works never-asked films first, and
two capped passes make progress. Every test mocks the network and the clock."""
import datetime
import io
import unittest
import urllib.error
from unittest import mock

import poc_pipeline as pp

TODAY = datetime.date(2026, 12, 21)


def _429(retry_after=None):
    headers = {"Retry-After": str(retry_after)} if retry_after is not None else {}
    return urllib.error.HTTPError("https://api.oscarbase.com/", 429, "Too Many Requests", headers,
                                  io.BytesIO(b'{"error":"Too many requests. Please slow down."}'))


def _fake_get_json(limited_calls=0, always=False, log=None):
    """Answers every OscarBase call with an empty listing, except the first `limited_calls` (or all,
    when `always`) which are 429s."""
    state = {"n": 0}

    def fake(url, retries=4, headers=None, retry_429=True):
        state["n"] += 1
        if log is not None:
            log.append(url)
        if always or state["n"] <= limited_calls:
            raise _429(5)
        return {"data": []}
    return fake


class WaitsOutRateLimit(unittest.TestCase):
    def setUp(self):
        pp.oscarbase_throttle_reset()
        self.sleeps = []
        p = mock.patch.object(pp.time, "sleep", side_effect=self.sleeps.append)
        p.start()
        self.addCleanup(p.stop)
        q = mock.patch.object(pp, "OSCARBASE_PACING", 0)
        q.start()
        self.addCleanup(q.stop)

    def test_a_429_then_success_continues_the_pass(self):
        movies = [{"tmdb_id": i, "cinema_date": "2020-01-01"} for i in range(1, 4)]
        with mock.patch.object(pp, "get_json", _fake_get_json(limited_calls=1)):
            out = pp.enrich_oscarbase_awards_nightly(movies, TODAY, {})
        self.assertEqual(out["ok"], 3)
        self.assertEqual(out["stop"], 0)
        self.assertFalse(out["rate_limited"])
        self.assertEqual(out["rate_limit_waits"], 1)
        self.assertIn(5, self.sleeps)   # honoured Retry-After
        self.assertGreater(pp.oscarbase_throttle_state()["pacing"], 0)   # and slowed down

    def test_repeated_429s_end_the_pass_cleanly_within_the_time_cap(self):
        movies = [{"tmdb_id": i, "cinema_date": "2020-01-01"} for i in range(1, 6)]
        with mock.patch.object(pp, "get_json", _fake_get_json(always=True)), \
             mock.patch.object(pp, "OSCARBASE_MAX_WAIT_S", 12), \
             mock.patch("sys.stdout", new_callable=io.StringIO):
            out = pp.enrich_oscarbase_awards_nightly(movies, TODAY, {})
        self.assertTrue(out["rate_limited"])
        self.assertEqual(out["stop"], 1)
        self.assertEqual(out["ok"], 0)
        self.assertLessEqual(pp.oscarbase_throttle_state()["waited"], 12)
        self.assertEqual(out["never_asked"], 5)

    def test_other_http_errors_are_not_treated_as_rate_limits(self):
        def boom(*a, **kw):
            raise urllib.error.HTTPError("u", 500, "err", {}, io.BytesIO(b""))
        movies = [{"tmdb_id": 1, "cinema_date": "2020-01-01"}]
        with mock.patch.object(pp, "get_json", boom), \
             mock.patch("sys.stdout", new_callable=io.StringIO):
            out = pp.enrich_oscarbase_awards_nightly(movies, TODAY, {})
        self.assertEqual(out["skip"], 1)
        self.assertFalse(out["rate_limited"])


class CandidateOrder(unittest.TestCase):
    def test_never_asked_released_then_upcoming_then_cached_oldest_first(self):
        yr = TODAY.year
        movies = [
            {"tmdb_id": 1, "cinema_date": f"{yr}-03-01"},    # cached, newer fetch
            {"tmdb_id": 2, "cinema_date": f"{yr + 1}-03-01"},  # never asked, upcoming
            {"tmdb_id": 3, "cinema_date": f"{yr}-02-01"},    # cached, older fetch
            {"tmdb_id": 4, "cinema_date": f"{yr}-01-01"},    # never asked, released
            {"tmdb_id": 5, "cinema_date": "2010-01-01"},     # cached, settled: not a candidate
        ]
        cache = {"1": {"nominations": [], "fetched_at": "2026-12-20"},
                 "3": {"nominations": [], "fetched_at": "2026-12-10"},
                 "5": {"nominations": [], "fetched_at": "2026-01-01"}}
        order = [m["tmdb_id"] for m in pp.oscarbase_candidate_order(movies, cache, TODAY)]
        self.assertEqual(order, [4, 2, 3, 1])

    def test_two_capped_passes_fetch_different_films(self):
        movies = [{"tmdb_id": i, "cinema_date": f"{TODAY.year}-01-{i:02d}"} for i in range(1, 9)]
        cache = {}
        fetched = []

        def fake_enrich(m, c):
            c[str(m["tmdb_id"])] = {"nominations": [], "fetched_at": "x"}
            fetched.append(m["tmdb_id"])
            return m
        with mock.patch.object(pp, "enrich_oscarbase", fake_enrich), \
             mock.patch.object(pp, "OSCARBASE_PACING", 0):
            pp.enrich_oscarbase_awards_nightly(movies, TODAY, cache, budget=3)
            first = list(fetched)
            fetched.clear()
            pp.enrich_oscarbase_awards_nightly(movies, TODAY, cache, budget=3)
        self.assertEqual(len(first), 3)
        self.assertEqual(len(fetched), 3)
        self.assertFalse(set(first) & set(fetched))

    def test_capped_passes_over_cached_recent_films_rotate_by_fetched_at(self):
        movies = [{"tmdb_id": i, "cinema_date": f"{TODAY.year}-01-{i:02d}"} for i in range(1, 7)]
        cache = {str(i): {"nominations": [], "fetched_at": f"2026-12-0{i}"} for i in range(1, 7)}
        seen = []

        def fake_enrich(m, c):
            c[str(m["tmdb_id"])] = {"nominations": [], "fetched_at": f"2026-12-2{len(seen) // 3}"}
            seen.append(m["tmdb_id"])
            return m
        with mock.patch.object(pp, "enrich_oscarbase", fake_enrich), \
             mock.patch.object(pp, "OSCARBASE_PACING", 0):
            pp.enrich_oscarbase_awards_nightly(movies, TODAY, cache, budget=3)
            pp.enrich_oscarbase_awards_nightly(movies, TODAY, cache, budget=3)
        self.assertEqual(sorted(seen), [1, 2, 3, 4, 5, 6])


if __name__ == "__main__":
    unittest.main()
