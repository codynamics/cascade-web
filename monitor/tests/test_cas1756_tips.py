"""CAS-1756: the "Did you know?" tips - day 3 (awards list) and day 5 (Streaming Analysis): the day, the fold-in at the
foot of the alert email, the standalone email on a day with no alert, once only, skipped for members already using
the feature, and recorded as sent only after a send landed."""
import datetime as dt
import unittest
from contextlib import redirect_stdout
from io import StringIO

from monitor.phases import email_phase
from monitor.store import InMemoryStore

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 11, 22, 6, 0, tzinfo=UTC)   # 17:00 AEDT, Sun 22 Nov 2026
SIGNUP = {3: "2026-11-19T01:00:00+00:00", 4: "2026-11-18T01:00:00+00:00", 5: "2026-11-17T01:00:00+00:00",
          7: "2026-11-15T01:00:00+00:00"}
PREFS = {"u1": {"in_app": True, "email_on": True, "email_address": "u1@example.test", "excluded_moments": []}}
CASCADES = [{"id": "c1", "user_id": "u1", "name": "Max", "active": True,
             "criteria": {"v": 2, "styles": {"Comedy": {"al": {"cinema": True}}}}}]
AWARDS_COPY, ANALYSIS_COPY = "Make an awards list", "See Streaming Analysis"


def _movies():
    return [{"tmdb_id": 3, "title": "Film Three", "status": ["in_cinema"]}]


def _alert():
    found = (NOW - dt.timedelta(hours=2)).isoformat()
    return {"id": "n1", "user_id": "u1", "cascade_id": "c1", "movie_id": "3", "moment": "hits_cinema",
            "cascade_name": "Max", "title": "Film Three", "detail": {}, "found_at": found, "read_at": None,
            "pushed_at": None, "emailed_at": None, "answer": None, "batch_id": None}


def _store(day, alerts=True, user_prefs=None):
    return InMemoryStore(cascades=CASCADES, notifications=[_alert()] if alerts else [], prefs=PREFS,
                         user_created={"u1": SIGNUP[day]}, user_prefs={"u1": user_prefs or {}})


def _run(store, fail=False):
    sent = []

    def send(to, subject, html, text):
        if fail:
            raise RuntimeError("boom")
        sent.append((to, subject, html, text))
    with redirect_stdout(StringIO()):
        email_phase(store, _movies(), NOW, send=send, scores_fn=lambda ids: {})
    return sent


class TipDays(unittest.TestCase):
    def test_day3_awards_day5_analysis_no_other_day(self):
        s3, s5 = _run(_store(3)), _run(_store(5))
        self.assertIn(AWARDS_COPY, s3[0][2]); self.assertIn("dl=awards", s3[0][2]); self.assertIn("cmp=dyk_awards", s3[0][2])
        self.assertNotIn(ANALYSIS_COPY, s3[0][2])
        self.assertIn(ANALYSIS_COPY, s5[0][2]); self.assertIn("cmp=dyk_analysis", s5[0][2])
        self.assertNotIn(AWARDS_COPY, s5[0][2])
        for day in (4, 7):
            html = _run(_store(day))[0][2]
            self.assertNotIn(AWARDS_COPY, html); self.assertNotIn(ANALYSIS_COPY, html)
            self.assertNotIn("Did you know?", html)

    def test_folded_into_the_alert_email_not_a_second_email(self):
        sent = _run(_store(3))
        self.assertEqual(len(sent), 1)
        self.assertIn("Film Three", sent[0][2]); self.assertIn("Did you know?", sent[0][3])


class SkipAndOnce(unittest.TestCase):
    def test_member_with_awards_list_gets_no_awards_tip(self):
        up = {"view": {"moods": [{"id": "m1", "v2": True, "awards": "won"}]}}
        self.assertNotIn(AWARDS_COPY, _run(_store(3, user_prefs=up))[0][2])
        up = {"view": {"moods": [{"id": "releases", "v2": True, "awards": "any"}]}}
        self.assertIn(AWARDS_COPY, _run(_store(3, user_prefs=up))[0][2])

    def test_member_who_opened_analysis_gets_no_analysis_tip(self):
        st = _store(5)
        st._events.add(("u1", "svc_analysis_opened"))
        self.assertNotIn(ANALYSIS_COPY, _run(st)[0][2])

    def test_once_only(self):
        st = _store(3)
        self.assertIn(AWARDS_COPY, _run(st)[0][2])
        st._notifications[0]["emailed_at"] = None   # a re-run the same day, alert still unsent
        self.assertNotIn(AWARDS_COPY, _run(st)[0][2])

    def test_skipped_tip_is_not_moved_later(self):
        st = _store(3, user_prefs={"view": {"moods": [{"awards": "nominated"}]}})
        _run(st)
        self.assertFalse(st.fetch_email_line_sent("u1", "dyk_awards"))
        self.assertNotIn(AWARDS_COPY, _run(_store(4, user_prefs={"view": {"moods": [{"awards": "nominated"}]}}))[0][2])


class Standalone(unittest.TestCase):
    def test_no_alerts_sends_own_small_email_and_records_it(self):
        st = _store(5, alerts=False)
        sent = _run(st)
        self.assertEqual(len(sent), 1)
        to, subject, html, text = sent[0]
        self.assertEqual(to, "u1@example.test"); self.assertEqual(subject, "Did you know?")
        self.assertIn(ANALYSIS_COPY, html); self.assertIn("Cascade only writes when something is worth your time", html)
        self.assertTrue(st.fetch_email_line_sent("u1", "dyk_analysis"))
        self.assertEqual(_run(st), [])   # once only

    def test_failed_send_does_not_mark_it_sent(self):
        st = _store(5, alerts=False)
        self.assertEqual(_run(st, fail=True), [])
        self.assertFalse(st.fetch_email_line_sent("u1", "dyk_analysis"))
        self.assertEqual(len(_run(st)), 1)   # a same-day re-run retries

    def test_failed_alert_send_does_not_mark_folded_tip_sent(self):
        st = _store(3)
        _run(st, fail=True)
        self.assertFalse(st.fetch_email_line_sent("u1", "dyk_awards"))

    def test_no_tip_day_no_alert_sends_nothing(self):
        self.assertEqual(_run(_store(4, alerts=False)), [])


if __name__ == "__main__":
    unittest.main()
