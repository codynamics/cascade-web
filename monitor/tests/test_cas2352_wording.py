"""CAS-2352: alert email and push wording. "film(s)" never appears; general text says "movies and shows" with the
server-side flag on and "movies" with it off; a single title names its own type."""
import datetime as dt
import re
import unittest

from monitor import InMemoryStore, render_digest
from monitor.__main__ import show_hits_for_run
from monitor.emailer import render_recap
from monitor.matching import Hit
from monitor.pusher import push_copy
from monitor.transitions import Transition
from monitor.tests.test_cas2343_show_alerts import TODAY, cascade, run, show

FILM = re.compile(r"\bfilms?\b", re.I)


def show_hits():
    progress = [{"user_id": "f", "show_id": "tv:1", "state": "watching", "season": 1},
                {"user_id": "f", "show_id": "tv:2", "state": "watching", "season": 1}]
    store = InMemoryStore(show_progress=progress, shows_enabled=True)
    return run(store, [show(1, "The Long Quiet"), show(2, "Second Show")], cascades=[cascade("f")])["f"]


def visible(s):
    return re.sub(r"https?://\S+", "", s)   # links carry the `#/film/<id>` route, never visible words


class WordingTests(unittest.TestCase):
    def test_flag_on_intro_says_movies_and_shows_and_no_film_anywhere(self):
        digest = render_digest(show_hits(), today=TODAY, shows_enabled=True)
        self.assertIn("2 movies and shows for you today", digest["text"])
        self.assertIn("2 movies and shows for you today", digest["html"])
        for part in ("text", "html", "subject"):
            text = re.sub(r'(href|src)="[^"]*"', "", digest[part]) if part == "html" else visible(digest[part])
            self.assertIsNone(FILM.search(text), (part, FILM.search(text) and text[FILM.search(text).start() - 30:][:80]))

    def test_flag_off_intro_says_movies(self):
        digest = render_digest(show_hits(), today=TODAY, shows_enabled=False)
        self.assertIn("2 movies for you today", digest["text"])
        self.assertNotIn("movies and shows", digest["html"])

    def test_one_title_names_its_own_type(self):
        digest = render_digest(show_hits()[:1], today=TODAY, shows_enabled=True)
        self.assertIn("1 show for you today", digest["text"])

    def test_recap_says_movies(self):
        out = render_recap({"genres": [("Drama", ["cinema"])], "films": []})
        for part in ("text", "html"):
            self.assertIsNone(FILM.search(visible(re.sub(r'(href|src)="[^"]*"', "", out[part]))))
        self.assertIn("MOVIES YOU SWITCHED AN ALERT ON FOR", out["text"])

    def test_push_wording_follows_the_title_type(self):
        for hit in show_hits():
            copy = push_copy(hit)
            self.assertRegex(copy["title"], r"^(New show|Show premiere|New season|Show )", copy)
            self.assertIsNone(FILM.search(copy["title"] + copy["body"]))
        movie = Hit(user_id="u", cascade_id="c1", cascade_name="C",
                    transition=Transition(movie_id="10", title="Dune", moment="announced"))
        self.assertTrue(push_copy(movie)["title"].startswith("New movie"))


if __name__ == "__main__":
    unittest.main()
