"""CAS-2343: TV show alerts in the monitor — a fixture show catalogue, the once-per-season ledger key, the flag-off
silence, and the email's SHOW tag. The Shows-list admission goes through the real shipped engine (shows_shim.mjs)."""
import datetime as dt
import unittest

from monitor import InMemoryStore, notification_rows, render_digest
from monitor.__main__ import show_hits_for_run
from monitor.shows import SHOW_MOMENTS, match_shows

TODAY = dt.date(2026, 12, 27)
iso = lambda n: (TODAY + dt.timedelta(days=n)).isoformat()


def show(n, title, **extra):
    rec = {"id": f"tv:{n}", "media": "show", "tmdb_id": n, "title": title, "year": "2024",
           "first_air_date": iso(-400), "latest_season_air_date": iso(5), "status_tmdb": "Returning Series",
           "show_type": "Scripted", "number_of_seasons": 2, "genres": ["Drama"], "age_rating": "MA 15+",
           "offers": [{"service": "Apple TV+", "type": "sub", "price": None}], "score": 86, "status": ["upcoming"],
           "seasons": [{"n": 1, "air_date": iso(-400), "episode_count": 8}, {"n": 2, "air_date": iso(5), "episode_count": 8}]}
    rec.update(extra)
    return rec


def drama_list():
    return {"id": "L1", "name": "Drama", "v2": True, "medium": "shows", "find": "genre", "styles": ["Drama"], "favs": [],
            "ages": [], "awards": "any", "years": 0, "show": "all", "sort": "score", "in": [], "out": [], "svc": None,
            "people": "", "showStatus": "any", "showLength": "any", "showProgress": "any"}


def cascade(uid, genres=()):
    return {"id": f"c-{uid}", "user_id": uid, "active": True,
            "criteria": {"v": 2, "styles": {g: {"showAl": True} for g in genres}}}


def run(store, shows, prev=None, cascades=(), prefs=None, watches=()):
    return show_hits_for_run(store, TODAY, list(cascades), prefs or {}, list(watches), {}, shows=shows,
                             prev_shows=[] if prev is None else prev)


class ShowAlertTests(unittest.TestCase):
    def store(self, enabled=True, progress=()):
        return InMemoryStore(show_progress=list(progress), shows_enabled=enabled)

    # AC1: a show premiering in 5 days -> exactly one show_premiere_week for the follower, none for a member with
    # Shows alerts off who doesn't follow it; a second run adds nothing (the ledger key).
    def test_premiere_week_follower_gets_one_other_member_none_and_no_duplicate(self):
        shows = [show(1, "The Long Quiet")]
        progress = [{"user_id": "follower", "show_id": "tv:1", "state": "watching", "season": 1}]
        cascades = [cascade("follower"), cascade("bystander")]
        store = self.store(progress=progress)
        hits = run(store, shows, cascades=cascades)
        self.assertEqual([h.transition.moment for h in hits["follower"]], ["show_premiere_week"])
        self.assertEqual(hits["follower"][0].transition.season, 2)
        self.assertNotIn("bystander", hits)
        rows = notification_rows(hits)
        self.assertEqual(len(rows), 1)
        self.assertIsNone(rows[0]["cascade_id"])
        self.assertEqual(rows[0]["movie_id"], "tv:1")
        self.assertEqual(rows[0]["detail"]["season"], 2)
        store.insert_notifications(rows)
        self.assertEqual(run(store, shows, cascades=cascades), {}, "a second run must not duplicate the alert")

    def test_genre_alert_member_needs_the_show_in_one_of_their_lists(self):
        shows = [show(1, "The Long Quiet"), show(2, "Comedy Hour", genres=["Comedy"])]
        prefs = {"u3": {"sub_services": ["Apple TV+"], "view": {"moods": [drama_list()]}}}
        cascades = [cascade("u3", genres=("Drama", "Comedy"))]
        hits = run(self.store(), shows, cascades=cascades, prefs=prefs)
        self.assertEqual([h.transition.movie_id for h in hits["u3"]], ["tv:1"], "Comedy Hour is in no Shows list")
        # the same member with the Drama switch off gets nothing
        self.assertEqual(run(self.store(), shows, cascades=[cascade("u3", genres=("Comedy",))], prefs=prefs), {})

    # AC3: flag off -> the monitor produces no show moments at all.
    def test_flag_off_produces_no_show_moments(self):
        progress = [{"user_id": "follower", "show_id": "tv:1", "state": "watching", "season": 1}]
        self.assertEqual(run(self.store(enabled=False, progress=progress), [show(1, "The Long Quiet")],
                             cascades=[cascade("follower")]), {})

    def test_change_driven_moments_stay_silent_without_a_yesterday(self):
        s = show(1, "Brand New", first_air_date=iso(30), seasons=[{"n": 1, "air_date": iso(30)}], status=["upcoming"])
        cascades = [cascade("u", genres=("Drama",))]
        prefs = {"u": {"sub_services": [], "view": {"moods": [drama_list()]}}}
        self.assertEqual(run(self.store(), [s], prev=[], cascades=cascades, prefs=prefs), {})
        # with a yesterday that lacks it, it is a new show with a first-air date: announced
        other = show(9, "Old", first_air_date=iso(-9), seasons=[{"n": 1, "air_date": iso(-9)}])
        hits = run(self.store(), [s, other], prev=[other], cascades=cascades, prefs=prefs)
        self.assertEqual([(h.transition.movie_id, h.transition.moment) for h in hits["u"]], [("tv:1", "show_announced")])

    def test_new_season_on_service_renewed_ended_and_on_service(self):
        prev = show(1, "Long Run", seasons=[{"n": 1, "air_date": iso(-400)}], first_air_date=iso(-400), offers=[],
                    status_tmdb="Returning Series", status=[])
        now = show(1, "Long Run", seasons=[{"n": 1, "air_date": iso(-400)}, {"n": 2, "air_date": iso(-1)},
                                           {"n": 3, "air_date": iso(90)}],
                   first_air_date=iso(-400), status_tmdb="Ended", number_of_seasons=3, status=["included_streaming"])
        progress = [{"user_id": "m", "show_id": "tv:1", "state": "up_to_date", "season": 1},
                    {"user_id": "fin", "show_id": "tv:1", "state": "finished", "season": 1}]
        prefs = {"m": {"sub_services": ["Apple TV+"]}, "fin": {"sub_services": ["Apple TV+"]}}
        hits = run(self.store(progress=progress), [now], prev=[prev], cascades=[cascade("m"), cascade("fin")], prefs=prefs)
        got = {h.transition.moment: h.transition.season for h in hits["m"]}
        self.assertEqual(got, {"show_new_season_on_service": 2, "show_renewed": 3, "show_ended": 3})
        self.assertNotIn("show_on_service", got, "the new-season alert already covers it: one alert, not two")
        # a member who has finished it hears about the renewal but not the ending
        self.assertEqual({h.transition.moment for h in hits["fin"]}, {"show_new_season_on_service", "show_renewed"})

    def test_leaving_only_where_the_data_has_a_leave_date(self):
        progress = [{"user_id": "m", "show_id": "tv:1", "state": "watching", "season": 1}]
        prefs = {"m": {"sub_services": ["Apple TV+"]}}
        plain = show(1, "Stays", seasons=[{"n": 1, "air_date": iso(-400)}], status=["included_streaming"])
        self.assertEqual(run(self.store(progress=progress), [plain], prefs=prefs, cascades=[cascade("m")]), {})
        leaving = show(1, "Goes", seasons=[{"n": 1, "air_date": iso(-400)}], status=["included_streaming"],
                       offers=[{"service": "Apple TV+", "type": "sub", "price": None, "leaves": iso(3)}])
        hits = run(self.store(progress=progress), [leaving], prefs=prefs, cascades=[cascade("m")])
        self.assertEqual([h.transition.moment for h in hits["m"]], ["show_leaving"])

    def test_muted_moment_is_never_sent(self):
        progress = [{"user_id": "m", "show_id": "tv:1", "state": "watching", "season": 1}]
        hits = match_shows([show(1, "X")], [], TODAY, user_prefs_rows={}, cascades=[], progress_rows=progress, watches=[],
                           admission={}, excluded={"m": {"show_premiere_week"}})
        self.assertEqual(hits, {})

    def test_alert_button_counts_as_following(self):
        watches = [{"user_id": "w", "movie_id": "tv:1", "windows": ["stream"]}]
        hits = run(self.store(), [show(1, "X")], watches=watches, cascades=[cascade("w")])
        self.assertEqual([h.transition.moment for h in hits["w"]], ["show_premiere_week"])

    def test_moment_names(self):
        self.assertEqual(len(SHOW_MOMENTS), 7)

    # Email: the SHOW tag, the season pill, and a MOVIE tag only beside a SHOW.
    def test_email_card_carries_the_show_tag(self):
        progress = [{"user_id": "f", "show_id": "tv:1", "state": "watching", "season": 1}]
        hits = run(self.store(progress=progress), [show(1, "The Long Quiet")], cascades=[cascade("f")])["f"]
        digest = render_digest(hits, today=TODAY)
        self.assertIn(">SHOW<", digest["html"])
        self.assertIn("SEASON 2 PREMIERES", digest["html"])
        self.assertIn("[SHOW] The Long Quiet", digest["text"])
        self.assertNotIn("MOVIE", digest["html"])
        self.assertIn("premieres this week", digest["subject"])


if __name__ == "__main__":
    unittest.main()
