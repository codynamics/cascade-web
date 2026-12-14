"""CAS-1567 / CAS-2026: the day-7 recap email, "Your first week with Cascade" - who gets it, that it is a snapshot
(alert-on genres + hand-alert films, never a relist, no answer buttons), that it is its own batch and its own
email beside a same-night alert (never swallowing it), and that it has no push and no ledger rows."""
import datetime as dt
import os
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest import mock

from monitor import answer_links as al
from monitor.phases import email_phase, push_phase
from monitor.store import InMemoryStore

UTC = dt.timezone.utc
# 17:00 AEDT on Sun 22 Nov 2026 = 06:00 UTC. Sydney sign-up dates: day 7 = Sun 15 Nov, day 6 = 16th, day 8 = 14th.
EMAIL_NOW = dt.datetime(2026, 11, 22, 6, 0, tzinfo=UTC)
SIGNUP = {"day7": "2026-11-15T01:00:00+00:00", "day6": "2026-11-16T01:00:00+00:00",
          "day8": "2026-11-14T01:00:00+00:00"}
PREFS = {"u1": {"in_app": True, "email_on": True, "email_address": "u1@example.test", "excluded_moments": []}}
CASCADES = [{"id": "c1", "user_id": "u1", "name": "Max", "active": True,
             "criteria": {"v": 2, "styles": {"Comedy": {"al": {"cinema": True, "stream": True}},
                                              "Horror": {"al": {"rent": True}},
                                              "Drama": {"al": {}}}}}]
WATCHES = [{"user_id": "u1", "movie_id": "3", "windows": ["stream"], "sources": {"stream": "manual"}},
           {"user_id": "u1", "movie_id": "4", "windows": ["in_cinema", "rent"], "sources": {}},
           {"user_id": "u1", "movie_id": "5", "windows": ["rent"], "sources": {"rent": "auto"}},   # the agent's, not the member's
           {"user_id": "u2", "movie_id": "6", "windows": ["stream"], "sources": {}}]
SECRET = "test-secret"


def _movies():
    return [{"tmdb_id": 3, "title": "Film Three", "status": ["in_cinema"]},
            {"tmdb_id": 4, "title": "Film Four", "status": ["upcoming"]},
            {"tmdb_id": 5, "title": "Film Five", "status": ["rental"]},
            {"tmdb_id": 11, "title": "Jumanji Open World", "status": ["included_streaming"]}]


def _row(n, movie, found_day, moment="hits_cinema", emailed=True, read=True):
    found = dt.datetime(2026, 11, found_day, 16, 0, tzinfo=UTC) - dt.timedelta(days=1)
    return {"id": f"n{n}", "user_id": "u1", "cascade_id": "c1", "movie_id": str(movie), "moment": moment,
            "cascade_name": "Max", "title": f"Film {movie}", "detail": {}, "found_at": found.isoformat(),
            "read_at": found.isoformat() if read else None, "pushed_at": found.isoformat(),
            "emailed_at": found.isoformat() if emailed else None, "answer": None, "batch_id": None}


def _store(signup="day7", rows=None, watches=None, cascades=None):
    return InMemoryStore(cascades=cascades if cascades is not None else CASCADES,
                         notifications=rows if rows is not None else [], prefs=PREFS, watches=watches if watches is not None else WATCHES,
                         user_created={"u1": SIGNUP[signup]},
                         user_prefs={"u1": {"watch_windows": {"premium": {"list": True}}}},
                         push_tokens=[{"user_id": "u1", "device_token": "tok"}])


def _run(store, now=EMAIL_NOW):
    sent = []
    with redirect_stdout(StringIO()), mock.patch.dict(os.environ, {al.SECRET_ENV: SECRET}):
        stats = email_phase(store, _movies(), now,
                            send=lambda to, subject, html, text: sent.append((to, subject, html, text)),
                            scores_fn=lambda ids: {})
    return stats, sent


def _week_rows():
    return [_row(i, i + 20, d) for i, d in {1: 16, 2: 17, 3: 18, 4: 19, 5: 20, 6: 21}.items()]


class WhoGetsIt(unittest.TestCase):
    def test_day_7_gets_exactly_one_recap(self):
        stats, sent = _run(_store(rows=_week_rows()))
        self.assertEqual((stats["sent"], len(sent)), (1, 1))
        self.assertEqual(sent[0][1], "Your first week with Cascade")

    def test_day_6_and_day_8_get_none(self):
        for signup in ("day6", "day8"):
            with self.subTest(signup=signup):
                stats, sent = _run(_store(signup, rows=_week_rows()))
                self.assertEqual((stats["sent"], sent), (0, []))

    def test_a_second_run_the_same_day_sends_nothing_new(self):
        store = _store(rows=_week_rows())
        _run(store)
        stats, sent = _run(store)
        self.assertEqual((stats["sent"], sent), (0, []))

    def test_a_failed_send_is_retried_by_a_rerun_the_same_day(self):
        store = _store(rows=_week_rows())

        def boom(*a):
            raise RuntimeError("resend down")
        with redirect_stdout(StringIO()):
            email_phase(store, _movies(), EMAIL_NOW, send=boom, scores_fn=lambda ids: {})
        stats, sent = _run(store)
        self.assertEqual(len(sent), 1)
        self.assertEqual(len([b for b in store.fetch_alert_batches("u1") if b["kind"] == "recap"]), 1)

    def test_it_is_sent_even_with_nothing_switched_on(self):
        stats, sent = _run(_store(rows=[], watches=[], cascades=[]))
        self.assertEqual(len(sent), 1)
        self.assertIn("None switched on yet.", sent[0][3])


class Snapshot(unittest.TestCase):
    def setUp(self):
        _, sent = _run(_store(rows=_week_rows()))
        self.subject, self.html, self.text = sent[0][1], sent[0][2], sent[0][3]

    def test_the_alert_on_genres_with_their_windows(self):
        self.assertIn("- Comedy: Cinema, Stream", self.text)
        self.assertIn("- Horror: Rent", self.text)
        self.assertNotIn("Drama", self.text)    # no window switched on
        self.assertIn("<b>Comedy</b>", self.html)

    def test_the_hand_alert_films_with_window_and_where_it_is_now(self):
        self.assertIn("- Film Three\n  Waiting for Stream · In cinemas now", self.text)
        self.assertIn("- Film Four\n  Waiting for Cinema / Rent · Coming to cinemas", self.text)
        self.assertNotIn("Film Five", self.text)    # an auto placement is the agent's, not the member's
        self.assertNotIn("Film 6", self.text)       # another member's

    def test_not_a_relist_no_counts_no_answer_buttons(self):
        for body in (self.html, self.text):
            for banned in ("films alerted", "to decide", "To decide", "WATCH ON", "WATCHED", "Still to decide",
                           "Film 21", "Film 26", "/a/", "answer"):
                self.assertNotIn(banned, body)

    def test_no_agent_anywhere(self):
        for body in (self.subject, self.html, self.text):
            self.assertNotIn("agent", body.lower())

    def test_a_line_on_how_to_change_either_and_the_standard_footer(self):
        self.assertIn("Change either any time in Cascade", self.text)
        self.assertIn("Change what I&rsquo;m told", self.html)


class SeparateFromTheNightsAlert(unittest.TestCase):
    def _store_with_tonights_alert(self):
        rows = _week_rows()
        # Jumanji hits_stream, found at 03:00 AEDT on the 22nd: this member's own unseen alert.
        rows.append(dict(_row(20, 11, 22, moment="hits_stream", emailed=False, read=False),
                         found_at="2026-11-21T16:00:00+00:00", title="Jumanji Open World"))
        return _store(rows=rows)

    def test_two_emails_one_alert_one_recap(self):
        store = self._store_with_tonights_alert()
        stats, sent = _run(store)
        self.assertEqual(len(sent), 2)
        subjects = [s[1] for s in sent]
        self.assertIn("Your first week with Cascade", subjects)
        alert = next(s for s in sent if s[1] != "Your first week with Cascade")
        self.assertIn("Jumanji Open World", alert[2])
        self.assertNotIn("first week", alert[2].lower())
        recap = next(s for s in sent if s[1] == "Your first week with Cascade")
        self.assertNotIn("Jumanji", recap[2])

    def test_two_batches_the_alert_batch_keeps_its_alert_and_the_recap_holds_no_rows(self):
        store = self._store_with_tonights_alert()
        _run(store)
        batches = store.fetch_alert_batches("u1")
        self.assertEqual(sorted(b["kind"] for b in batches), ["daily", "recap"])
        alert_batch = next(b for b in batches if b["kind"] == "daily")
        recap_batch = next(b for b in batches if b["kind"] == "recap")
        self.assertTrue(alert_batch["emailed_at"] and recap_batch["emailed_at"])
        jumanji = next(r for r in store._notifications if r["id"] == "n20")
        self.assertEqual(jumanji["batch_id"], alert_batch["id"])
        self.assertTrue(jumanji["emailed_at"])
        self.assertEqual([r for r in store._notifications if r.get("batch_id") == recap_batch["id"]], [])
        self.assertEqual([r for r in store._notifications if r["moment"] == "recap"], [])

    def test_no_push_for_the_recap(self):
        store = _store(rows=_week_rows())
        _run(store)
        sent = []
        push_now = dt.datetime(2026, 11, 22, 20, 30, tzinfo=UTC)
        with redirect_stdout(StringIO()):
            stats = push_phase(store, push_now, send=lambda *a, **k: sent.append(a) or True)
        self.assertEqual((stats["attempted"], sent), (0, []))
        self.assertEqual([b for b in store.fetch_alert_batches("u1") if b.get("pushed_at")], [])


if __name__ == "__main__":
    unittest.main()


class Cas2111KnowsLine(unittest.TestCase):
    """CAS-2111: the recap carries 'How well Cascade knows you: A% -> B%' from user_prefs.view.knows."""

    def _html_text(self, view):
        store = _store()
        store._user_prefs = {"u1": {"view": view}}
        from monitor import recap as recap_mod
        from monitor.emailer import render_recap
        recap, _ = recap_mod.prepare(store, "u1", CASCADES, {}, EMAIL_NOW, write=False)
        return recap, render_recap(recap)

    def test_line_has_both_values(self):
        recap, out = self._html_text({"knows": {"d0": 4, "now": 37}})
        self.assertEqual(recap["knows"], (4, 37))
        self.assertIn("How well Cascade knows you: 4% → 37%", out["text"])
        self.assertIn("How well Cascade knows you: 4% → 37%", out["html"])

    def test_no_line_when_app_never_wrote_it(self):
        recap, out = self._html_text({})
        self.assertIsNone(recap["knows"])
        self.assertNotIn("How well Cascade knows you", out["text"])
