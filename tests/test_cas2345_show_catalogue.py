"""CAS-2345 — TV show catalogue: ids/media/status invariants, target-series paging + regex + always-include,
genre mapping, and zero Watchmode calls on the show path.

Run: python -m unittest tests.test_cas2345_show_catalogue
"""
import datetime
import json
import os
import unittest
from unittest import mock

import poc_pipeline as pp
import shows_pipeline as sp

TODAY = datetime.date(2026, 12, 27)
FIX = os.path.join(os.path.dirname(__file__), "fixtures", "cas2345_search_tv_real_housewives.json")
SEARCH_PAGES = json.load(open(FIX, encoding="utf-8"))
TARGETS = [{"query": "Real Housewives", "name_regex": "^The Real Housewives"}]


def _detail(i, name="Show", first="2020-01-01", seasons=((1, "2020-01-01"),), genres=("Drama",), status="Ended"):
    return {"id": i, "name": name, "first_air_date": first, "last_air_date": first, "status": status,
            "genres": [{"name": g} for g in genres], "number_of_seasons": len(seasons), "number_of_episodes": 8,
            "seasons": [{"season_number": 0, "air_date": "2019-01-01", "name": "Specials"}] +
                       [{"season_number": n, "air_date": d, "episode_count": 8, "name": f"S{n}"} for n, d in seasons],
            "content_ratings": {"results": [{"iso_3166_1": "US", "rating": "TV-MA"}]},
            "aggregate_credits": {"cast": [{"name": f"C{k}", "order": k} for k in range(6)]},
            "videos": {"results": []}, "created_by": [{"name": "Maker"}], "vote_average": 8.0, "vote_count": 450,
            "popularity": 10, "overview": "x", "poster_path": "/p.jpg"}


class FakeTmdb:
    """Routes every show-path URL; records them so a test can assert nothing but TMDB was called."""
    def __init__(self, providers=None):
        self.urls, self.providers = [], providers or {}

    def __call__(self, url):
        self.urls.append(url)
        if "/search/tv" in url:
            page = int(url.split("page=")[1].split("&")[0])
            return SEARCH_PAGES[page - 1]
        if "/discover/tv" in url:
            return {"results": [{"id": 5}, {"id": 6}]} if "page=1&" in url + "&" or url.endswith("page=1") else {"results": []}
        if "/on_the_air" in url or "/airing_today" in url:
            return {"results": []}
        if "/watch/providers" in url:
            tid = int(url.split("/tv/")[1].split("/")[0])
            return {"results": {"AU": self.providers[tid]} if tid in self.providers else {}}
        tid = int(url.split("/tv/")[1].split("?")[0])
        return _detail(tid, name=f"Show {tid}")


class GenreMapping(unittest.TestCase):
    def test_mapping(self):
        self.assertEqual(sp.map_genres(["Sci-Fi & Fantasy"]), ["Science Fiction", "Fantasy"])
        self.assertEqual(sp.map_genres(["Action & Adventure"]), ["Action", "Adventure"])
        self.assertEqual(sp.map_genres(["War & Politics"]), ["War"])
        self.assertEqual(sp.map_genres(["Reality"]), ["Reality"])
        self.assertEqual(sp.map_genres(["Talk"]), [])
        self.assertEqual(sp.map_genres(["Talk", "Comedy", "Soap", "News"]), ["Comedy"])

    def test_raw_kept_and_main_genre_first(self):
        r = sp.build_show_record(_detail(1, genres=("Talk", "Sci-Fi & Fantasy")), {}, TODAY)
        self.assertEqual(r["tv_genres_raw"], ["Talk", "Sci-Fi & Fantasy"])
        self.assertEqual(r["genres"][0], "Science Fiction")


class RecordShape(unittest.TestCase):
    def test_fields_and_status(self):
        prov = {"flatrate": ["Netflix"], "rent": [], "buy": [], "ads": [], "free": [], "jw_link": "http://jw"}
        r = sp.build_show_record(_detail(7, seasons=((1, "2020-01-01"), (2, "2022-05-01"), (3, None))), prov, TODAY)
        self.assertEqual((r["id"], r["media"], r["tmdb_id"]), ("tv:7", "show", 7))
        self.assertEqual([s["n"] for s in r["seasons"]], [1, 2, 3])          # no season 0
        self.assertEqual(r["latest_season_air_date"], "2022-05-01")
        self.assertEqual(r["status"], ["included_streaming"])
        self.assertEqual(r["score"], round((80 * 450 + 3000) / 500))
        self.assertEqual(r["score_src"], "tmdb")
        self.assertEqual(r["age_rating"], "MA 15+")
        self.assertEqual(len(r["cast"]), 4)

    def test_status_vocabulary(self):
        up = sp.build_show_record(_detail(1, seasons=((1, "2027-03-01"),)), {}, TODAY)
        self.assertEqual(up["status"], ["upcoming"])
        rent = sp.build_show_record(_detail(2), {"rent": ["Apple TV"]}, TODAY)
        self.assertEqual(rent["status"], ["rental"])
        none = sp.build_show_record(_detail(3), {}, TODAY)
        self.assertEqual(none["status"], [])
        for r in (up, rent, none):
            self.assertFalse({"in_cinema", "opening_week"} & set(r["status"]))


class TargetSeries(unittest.TestCase):
    def test_paging_regex_and_always_include(self):
        fake = FakeTmdb()
        with mock.patch.object(sp, "_get", fake), mock.patch.object(pp, "TMDB_PACING", 0), \
             mock.patch.object(pp, "TMDB_KEY", "k"):
            recs, found = sp.build_show_catalogue(TODAY, previous={}, targets=TARGETS, cap=0)
        expected = {r["id"] for p in SEARCH_PAGES for r in p["results"] if r["name"].startswith("The Real Housewives")}
        self.assertEqual(len(expected), 17)
        self.assertEqual(set(found), expected)
        ids = {r["tmdb_id"] for r in recs}
        self.assertTrue(expected <= ids)                                     # all present with cap=0, no offers
        self.assertTrue(all(r["offers"] == [] for r in recs))
        self.assertNotIn(2000, ids)                                          # regex excludes look-alikes
        self.assertEqual(sum("/search/tv" in u for u in fake.urls), 3)       # every page was fetched

    def test_ceiling_never_cuts_targets(self):
        with mock.patch.object(sp, "_get", FakeTmdb()), mock.patch.object(pp, "TMDB_PACING", 0), \
             mock.patch.object(pp, "TMDB_KEY", "k"):
            recs, found = sp.build_show_catalogue(TODAY, previous={}, targets=TARGETS, cap=1)
        self.assertTrue(set(found) <= {r["tmdb_id"] for r in recs})


class PublishAndInvariants(unittest.TestCase):
    def test_publish_and_coverage(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d, mock.patch.object(sp, "_get", FakeTmdb()), \
             mock.patch.object(pp, "TMDB_PACING", 0), mock.patch.object(pp, "TMDB_KEY", "k"), \
             mock.patch.object(pp, "CATALOGUE_DIR", os.path.join(d, "catalogue")), \
             mock.patch.object(pp, "STATE_DIR", os.path.join(d, "state")), \
             mock.patch.object(pp, "CATALOGUE_POINTER", os.path.join(d, "catalogue.json")), \
             mock.patch.object(sp, "SHOWS_POINTER", os.path.join(d, "shows.json")), \
             mock.patch.object(sp, "SHOW_COVERAGE_FILE", os.path.join(d, "state", "show_coverage.json")), \
             mock.patch.object(sp, "HERE", d), mock.patch.object(sp, "TARGETS_FILE", os.path.join(d, "t.json")):
            json.dump({"target_shows": TARGETS}, open(os.path.join(d, "t.json"), "w"))
            self.assertEqual(sp.run_shows(TODAY), 0)
            ptr = json.load(open(os.path.join(d, "shows.json")))
            recs = json.load(open(os.path.join(d, ptr["file"])))
            self.assertEqual(ptr["count"], len(recs))
            self.assertTrue(all(r["id"].startswith("tv:") and r["media"] == "show" for r in recs))
            self.assertFalse(any({"in_cinema", "opening_week"} & set(r["status"]) for r in recs))
            cov = json.load(open(os.path.join(d, "state", "show_coverage.json")))
            self.assertGreaterEqual(cov["target_count"], 10)
            self.assertTrue(all(t.startswith("The Real Housewives") for t in cov["target_titles"]))
            # a film-catalogue write must leave shows.* alone
            pp.write_catalogue([], "2026-12-27")
            self.assertTrue(os.path.exists(os.path.join(d, ptr["file"])))

    def test_failure_returns_nonzero_without_raising(self):
        with mock.patch.object(sp, "build_show_catalogue", side_effect=RuntimeError("boom")), \
             mock.patch.object(pp, "TMDB_KEY", "k"):
            self.assertEqual(sp.run_shows(TODAY), 1)


class NoWatchmode(unittest.TestCase):
    def test_show_path_never_calls_watchmode(self):
        fake = FakeTmdb()
        with mock.patch.object(sp, "_get", fake), mock.patch.object(pp, "TMDB_PACING", 0), \
             mock.patch.object(pp, "TMDB_KEY", "k"), \
             mock.patch.object(pp, "_fetch_watchmode_title_details") as wm_details, \
             mock.patch.object(pp, "_fetch_watchmode_idmap") as wm_idmap, \
             mock.patch.object(pp, "enrich_watchmode_fields") as wm_enrich, \
             mock.patch.object(pp, "get_json", side_effect=AssertionError("show path must go through TMDB seam")):
            sp.build_show_catalogue(TODAY, previous={}, targets=TARGETS, cap=2)
        for m in (wm_details, wm_idmap, wm_enrich):
            m.assert_not_called()
        self.assertFalse(any("watchmode" in u for u in fake.urls))


if __name__ == "__main__":
    unittest.main()
