"""CAS-2015: cinema alert rules for one-agent (v2) accounts."""
import unittest

from monitor.matching import match
from monitor.transitions import Transition

CINEMA = {"cinema": True, "rent": True, "stream": True}
OFF = {"cinema": False, "rent": False, "stream": False}


def _movie(genre="Crime", upcoming="2026-12-10"):
    return {"tmdb_id": 7001, "title": "Fixture", "genres": [genre], "status": ["upcoming"],
            "cinema_date": "2026-12-20", "offers": [], "window_dates": {"upcoming": upcoming}}


def _cascade(genre="Crime", al=CINEMA):
    return [{"id": "c1", "user_id": "u1", "name": "Pixel", "active": True,
             "alert_moments": ["announced", "hits_cinema", "hits_rent", "hits_stream"],
             "criteria": {"v": 2, "styles": {genre: {"bar": 1, "al": al}}}}]


ADMIT = {"c1": {"today": {"7001"}, "yesterday": set()}}


def _fire(moment, cascades=None, movie=None, watches=None, created=None):
    movie = movie or _movie()
    t = Transition("7001", "Fixture", moment, movie=movie)
    hits = match(cascades or _cascade(), [t], admission=ADMIT, film_watches=watches or [],
                 user_created={"u1": created} if created else None)
    return len(hits.get("u1", []))


def _watch(window, source="manual"):
    return [{"user_id": "u1", "movie_id": "7001", "windows": [window], "sources": {window: source}}]


class AnnouncedRules(unittest.TestCase):
    def test_upcoming_before_signup_gets_no_announced(self):
        self.assertEqual(_fire("announced", created="2026-12-12T00:00:00+00:00"), 0)

    def test_first_seen_after_signup_announces_with_cinema_alert_on(self):
        self.assertEqual(_fire("announced", created="2026-12-05T00:00:00+00:00"), 1)

    def test_genre_off_or_include_gets_no_announced(self):
        self.assertEqual(_fire("announced", cascades=_cascade(al=OFF), created="2026-12-05T00:00:00+00:00"), 0)


class LaterWindowSilences(unittest.TestCase):
    def test_stream_placement_silences_every_cinema_moment_and_earlier_arrivals(self):
        w = _watch("stream")
        for moment in ("announced", "opens_soon", "hits_cinema", "past_opening_weekend",
                       "hits_rent", "hits_pvod"):
            self.assertEqual(_fire(moment, watches=w), 0, moment)

    def test_stream_placement_then_hits_stream_fires(self):
        self.assertEqual(_fire("hits_stream", watches=_watch("stream")), 1)

    def test_email_answer_placement_matches_app_placement(self):
        # An email answer writes the same manual film_watch row the app does.
        app = _watch("stream")
        email = [{"user_id": "u1", "movie_id": "7001", "windows": ["stream"], "sources": {"stream": "manual"}}]
        for moment in ("announced", "hits_cinema", "opens_soon"):
            self.assertEqual(_fire(moment, watches=app), _fire(moment, watches=email))

    def test_hand_set_cinema_gets_cinema_moments(self):
        w = _watch("in_cinema")
        self.assertEqual(_fire("hits_cinema", watches=w), 1)
        self.assertEqual(_fire("opens_soon", watches=w), 1)
        self.assertEqual(_fire("past_opening_weekend", watches=w), 1)


if __name__ == "__main__":
    unittest.main()
