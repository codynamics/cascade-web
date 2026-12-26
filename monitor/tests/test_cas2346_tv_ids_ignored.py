"""CAS-2346: show ids ('tv:<tmdb id>') may sit in user_films / film_watch / notifications. The monitor's
readers must carry them through harmlessly (no int() of the id, no catalogue lookup that throws) until the
alerts ticket handles shows."""
import unittest

from monitor import matching
from monitor.store import InMemoryStore, _fixture_ids_only


class TvIdsAreIgnored(unittest.TestCase):
    def setUp(self):
        self.store = InMemoryStore(
            user_films=[{"user_id": "u1", "movie_id": "tv:123", "status": "liked"},
                        {"user_id": "u1", "movie_id": "123", "status": "wow"}],
            watches=[{"user_id": "u1", "movie_id": "tv:123", "windows": ["streaming"], "sources": {}}],
            notifications=[{"user_id": "u1", "movie_id": "tv:123", "moment": "streaming", "cascade_id": None}],
        )

    def test_store_readers_do_not_throw(self):
        self.assertEqual(len(self.store.fetch_user_films()), 2)
        self.assertIn("tv:123", self.store.fetch_user_held_ids())
        self.assertEqual(len(self.store.fetch_film_watches()), 1)
        self.store.fetch_watch_notification_keys()

    def test_fixture_sweeps_skip_tv_ids(self):
        self.assertEqual(_fixture_ids_only(["tv:123", "999000005"]), ["999000005"])
        self.assertEqual(self.store.delete_notifications_for_movie_ids(["tv:123"]), 0)
        self.assertEqual(self.store.delete_film_watch_for_movie_ids(["tv:123"]), 0)

    def test_matching_ignores_tv_rows(self):
        statuses = {"u1": self.store.fetch_user_films()}
        prefs = {"u1": {"view": {"moods": [{"v2": True, "in": ["tv:123"]}]}}}
        # opinioned (watched) show ids are removed from the hand-picked set, like any film
        self.assertEqual(matching.hand_picked_pairs(prefs, statuses), set())
        hits = matching.match_film_watches(self.store.fetch_film_watches(), [],
                                           already=self.store.fetch_watch_notification_keys())
        self.assertFalse(any(hits.values()))


if __name__ == "__main__":
    unittest.main()
