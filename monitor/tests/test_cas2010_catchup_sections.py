"""CAS-2010: the catch-up email's sections are the app's Alerts-screen sections - same order, same headings."""
import re
import unittest
from pathlib import Path

from monitor import emailer
from monitor.catchup import SECTION_LABEL, SECTION_ORDER, STAGE_SECTION
from monitor.matching import Hit
from monitor.transitions import Transition

TEMPLATE = (Path(__file__).resolve().parents[2] / "app_template.html").read_text(encoding="utf-8")


def _hit(mid, title, status, stage, cinema_date=None, moment="catchup"):
    movie = {"tmdb_id": mid, "title": title, "status": [status], "cinema_date": cinema_date}
    t = Transition(movie_id=str(mid), title=title, moment=moment, services=[], price=None, movie=movie,
                   stage=stage)
    return Hit(user_id="u", cascade_id="c", cascade_name="Cascade", transition=t, channels=[])


def _render(hits):
    return emailer._render_catchup(hits, "https://example.test", None, {}, "catchup_alert", "b1",
                                   emailer._html.escape)


class SectionsMatchTheApp(unittest.TestCase):
    def test_order_and_headings_are_read_from_the_apps_own_source(self):
        order = re.search(r"const LISTING_ORDER = \[([^\]]*)\]", TEMPLATE).group(1)
        self.assertEqual(tuple(re.findall(r'"(\w+)"', order)), SECTION_ORDER)
        block = re.search(r"const STATUS_LABEL = \{(.*?)\n\};", TEMPLATE, re.S).group(1)
        app = dict(re.findall(r'(\w+):"([^"]*)"', re.sub(r"//[^\n]*", "", block)))
        for key in SECTION_ORDER:
            self.assertEqual(SECTION_LABEL[key], app[key])
        self.assertEqual(set(STAGE_SECTION.values()) - set(SECTION_ORDER), set())


class CatchupEmailSections(unittest.TestCase):
    def setUp(self):
        # supplied in the old stage order (cinema, coming, streaming) - the email must reorder to the app's
        self.hits = [
            _hit(1, "Cinema A", "in_cinema", "cinema"), _hit(2, "Cinema B", "in_cinema", "cinema"),
            _hit(3, "Later", "upcoming", "coming", "2027-02-01"), _hit(4, "Sooner", "upcoming", "coming", "2027-01-01"),
            _hit(5, "Streamer", "included_streaming", "streaming"),
            _hit(6, "Extra", "in_cinema", "cinema", moment="hits_cinema"),
        ]
        self.out = _render(self.hits)

    def test_html_sections_follow_the_apps_order_with_its_headings(self):
        html = self.out["html"]
        heads = ["Upcoming", "In Cinema", "Stream (included)", "Also found for you"]
        pos = [html.index(f">{h}</div>") for h in heads]
        self.assertEqual(pos, sorted(pos))
        self.assertNotIn("Coming to cinemas", html)
        self.assertNotIn("In cinemas now", html)

    def test_film_order_within_sections(self):
        html = self.out["html"]
        self.assertLess(html.index("Sooner"), html.index("Later"))      # upcoming: soonest first, as the app
        self.assertLess(html.index("Cinema A"), html.index("Cinema B"))  # otherwise the list's own order

    def test_headings_are_section_titles_with_a_visible_break(self):
        html = self.out["html"]
        self.assertIn("font-size:22px;font-weight:800", html)
        self.assertNotIn("letter-spacing:0.5px;text-transform:uppercase;color:#7C5CFF", html)   # the old small-caps label
        self.assertGreaterEqual(html.count("border-top:3px solid"), 4)

    def test_plain_text_has_the_same_order_and_headings_each_on_its_own_line(self):
        lines = self.out["text"].split("\n")
        heads = [l for l in lines if l in ("Upcoming", "In Cinema", "Stream (included)", "Also found for you")]
        self.assertEqual(heads, ["Upcoming", "In Cinema", "Stream (included)", "Also found for you"])
        for h in heads:
            self.assertEqual(lines[lines.index(h) - 1], "")
        t = self.out["text"]
        self.assertLess(t.index("Sooner"), t.index("Later"))

    def test_a_film_without_a_catalogue_status_falls_into_its_stages_section(self):
        h = _hit(7, "Bare", "none", "coming")
        self.assertEqual(emailer._section_of(h), "upcoming")


if __name__ == "__main__":
    unittest.main()
