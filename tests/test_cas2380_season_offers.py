"""CAS-2380 — per-season streaming offers and the split-seasons report.

Run: python -m unittest tests.test_cas2380_season_offers
"""
import datetime
import unittest
from unittest import mock

import poc_pipeline as pp
import shows_pipeline as sp
from tests.test_cas2345_show_catalogue import _detail

TODAY = datetime.date(2026, 12, 27)
TWO = ((1, "2020-01-01"), (2, "2022-05-01"))


def _fake(season_provs):
    def get(url):
        if "/season/" in url:
            n = int(url.split("/season/")[1].split("/")[0])
            if season_provs.get(n) is None:
                raise RuntimeError("boom")
            return {"results": {"AU": season_provs[n]}}
        if "/watch/providers" in url:
            return {"results": {"AU": {"flatrate": [{"provider_name": "Netflix"}]}}}
        return _detail(9, name="Split Show", seasons=TWO)
    return get


class SeasonOffers(unittest.TestCase):
    def _fetch(self, season_provs):
        with mock.patch.object(sp, "_get", _fake(season_provs)), mock.patch.object(pp, "TMDB_PACING", 0), \
             mock.patch.object(pp, "TMDB_KEY", "k"):
            return sp._fetch_show(9, TODAY)

    def test_split_show(self):
        rec = self._fetch({1: {"flatrate": [{"provider_name": "Netflix"}]}, 2: {"flatrate": [{"provider_name": "Stan"}]}})
        for s in rec["seasons"]:
            s["offers"] = [{**o} for o in s["offers"]]
        self.assertEqual([o["service"] for o in rec["seasons"][0]["offers"]], ["Netflix"])
        self.assertEqual([o["service"] for o in rec["seasons"][1]["offers"]], ["Stan"])
        rep = sp.build_season_offers_report([rec], TODAY, "x")
        self.assertEqual((rep["multi_season_shows"], rep["with_season_data"], rep["split"]), (1, 1, 1))
        self.assertEqual(rep["services"]["Netflix"], {"on_some_seasons_only": 1, "on_all_seasons": 0})
        self.assertEqual(rep["examples"][0]["seasons"], {"1": ["Netflix"], "2": ["Stan"]})

    def test_unsplit_show_and_show_level_untouched(self):
        same = {"flatrate": [{"provider_name": "Netflix"}]}
        rec = self._fetch({1: same, 2: same})
        plain = sp.build_show_record(_detail(9, name="Split Show", seasons=TWO), {"flatrate": ["Netflix"], "jw_link": None}, TODAY)
        self.assertEqual(rec["offers"], plain["offers"])
        self.assertEqual(rec["status"], plain["status"])
        self.assertEqual(sp.build_season_offers_report([rec], TODAY, "x")["split"], 0)

    def test_failed_season_is_skipped(self):
        rec = self._fetch({1: {"flatrate": [{"provider_name": "Netflix"}]}, 2: None})
        self.assertIn("offers", rec["seasons"][0])
        self.assertNotIn("offers", rec["seasons"][1])
        self.assertEqual(sp.build_season_offers_report([rec], TODAY, "x")["with_season_data"], 0)

    def test_build_show_record_season_provs(self):
        rec = sp.build_show_record(_detail(9, seasons=TWO), {}, TODAY,
                                   season_provs={1: {"flatrate": ["Netflix"]}, 2: {"flatrate": ["Stan"]}})
        self.assertEqual(rec["seasons"][1]["offers"][0]["service"], "Stan")


if __name__ == "__main__":
    unittest.main()
