"""CAS-2016: a v2 agent alerts for a window when ANY of the film's genres has it switched on."""
import unittest

from monitor.matching import one_agent_alerts


def _crit(**al_by_genre):
    return {"v": 2, "styles": {g: {"bar": 50, "al": {"cinema": on, "rent": False, "stream": False}}
                               for g, on in al_by_genre.items()}}


class AnyGenreAlertTests(unittest.TestCase):
    film = {"genres": ["Drama", "Crime", "Thriller"]}

    def test_only_a_later_genre_on(self):
        c = _crit(Drama=False, Crime=True, Thriller=False)
        self.assertTrue(one_agent_alerts(self.film, c, "cinema"))

    def test_all_genres_off(self):
        c = _crit(Drama=False, Crime=False, Thriller=False)
        self.assertFalse(one_agent_alerts(self.film, c, "cinema"))

    def test_other_window_still_off(self):
        c = _crit(Crime=True)
        self.assertFalse(one_agent_alerts(self.film, c, "rent"))

    def test_no_genres(self):
        self.assertFalse(one_agent_alerts({"genres": []}, _crit(Crime=True), "cinema"))


if __name__ == "__main__":
    unittest.main()
