"""CAS-2180: a targeted find (--target-user) asks the database for that member's agent_films only."""
import io
import json
import unittest
import urllib.parse
from contextlib import redirect_stdout
from unittest import mock

from monitor.__main__ import _store_call
from monitor.store import InMemoryStore, SupabaseStore

ROWS = [
    {"user_id": "u-A", "cascade_id": "c1", "movie_id": 1, "admission_score": 80, "admission_status": "in"},
    {"user_id": "u-B", "cascade_id": "c2", "movie_id": 2, "admission_score": 70, "admission_status": "in"},
    {"user_id": "u-A", "cascade_id": "c1", "movie_id": 3, "admission_score": 60, "admission_status": "in"},
]


class Resp:
    def __init__(self, rows): self._b = json.dumps(rows).encode()
    def read(self): return self._b
    def __enter__(self): return self
    def __exit__(self, *a): return False
    headers = {}
    status = 200


class TargetedAgentFilms(unittest.TestCase):
    def test_database_is_asked_for_only_that_users_rows(self):
        store = SupabaseStore("https://example.test.invalid", "fake-key")
        urls = []

        def fake(req, *a, **k):
            urls.append(req.full_url)
            return Resp([])
        with mock.patch("monitor.store.urllib.request.urlopen", side_effect=fake):
            store.fetch_agent_films(user_id="u-A")
            store.fetch_agent_films()
        self.assertIn("user_id=eq.u-A", urls[0])
        self.assertNotIn("user_id=eq.", urls[-1])

    def test_user_id_is_url_quoted(self):
        store = SupabaseStore("https://example.test.invalid", "fake-key")
        urls = []
        with mock.patch("monitor.store.urllib.request.urlopen",
                        side_effect=lambda req, *a, **k: (urls.append(req.full_url), Resp([]))[1]):
            store.fetch_agent_films(user_id="a&user_id=neq.x")
        self.assertIn("user_id=eq." + urllib.parse.quote("a&user_id=neq.x", safe=""), urls[0])

    def test_same_hits_as_filtering_afterwards(self):
        store = InMemoryStore(agent_films=ROWS) if "agent_films" in InMemoryStore.__init__.__code__.co_varnames else None
        if store is None:
            self.skipTest("InMemoryStore has no agent_films kwarg")
        scoped = _store_call(store, "fetch_agent_films", [], user_id="u-A")
        late = [r for r in store.fetch_agent_films() if r["user_id"] == "u-A"]
        self.assertEqual(scoped, late)
        self.assertEqual(len(scoped), 2)

    def test_store_without_the_kwarg_still_works(self):
        class Old:
            def fetch_agent_films(self): return ROWS
        self.assertEqual(_store_call(Old(), "fetch_agent_films", [], user_id="u-A"), ROWS)


if __name__ == "__main__":
    unittest.main()
