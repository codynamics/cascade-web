"""CAS-2024: email URLs join site URL + path safely; staging/production guard."""
import os
import unittest
from unittest import mock

from monitor import emailer
from monitor.answer_links import answer_url
from monitor.batches import batch_url


class SiteUrlTests(unittest.TestCase):
    def test_answer_url_one_slash(self):
        self.assertEqual(answer_url("https://x.com", "T"), "https://x.com/a/?t=T")
        self.assertEqual(answer_url("https://x.com/", "T"), "https://x.com/a/?t=T")

    def test_batch_url_one_slash(self):
        self.assertEqual(batch_url("https://x.com", 5), "https://x.com/?dl=alerts:batch:5")
        self.assertEqual(batch_url("https://x.com/", 5, 9), "https://x.com/?dl=alerts:batch:5&film=9")

    def test_resolve_adds_slash(self):
        with mock.patch.dict(os.environ, {"CASCADE_ENV": "production"}):
            self.assertEqual(emailer.resolve_site_url("https://cascademovies.com"), "https://cascademovies.com/")

    def test_staging_defaults_to_staging_site(self):
        env = {k: v for k, v in os.environ.items() if k != "CASCADE_SITE_URL"}
        env["CASCADE_ENV"] = "staging"
        with mock.patch.dict(os.environ, env, clear=True):
            self.assertEqual(emailer.resolve_site_url(), emailer.STAGING_SITE_URL)

    def test_staging_with_production_url_raises(self):
        with mock.patch.dict(os.environ, {"CASCADE_ENV": "staging"}):
            with self.assertRaises(ValueError):
                emailer.resolve_site_url("https://cascademovies.com")
            with self.assertRaises(ValueError):
                emailer.render_digest([], site_url="https://cascademovies.com/")

    def test_production_with_staging_url_raises(self):
        with mock.patch.dict(os.environ, {"CASCADE_ENV": "production"}):
            with self.assertRaises(ValueError):
                emailer.resolve_site_url("https://cascade-web-3x1.pages.dev/")


if __name__ == "__main__":
    unittest.main()
