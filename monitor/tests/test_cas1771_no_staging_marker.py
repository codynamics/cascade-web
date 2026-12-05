"""CAS-1771: every monitor/ email (and the edge-function sign-in email), rendered with production config, carries no
staging marker in its subject, sender name or body."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "ci"))
import email_paths  # noqa: E402


class NoStagingMarker(unittest.TestCase):
    def test_each_email_path_is_clean_in_production(self):
        paths = email_paths.render_all()
        self.assertGreaterEqual(len(paths), 8)
        for name, parts in paths.items():
            with self.subTest(path=name):
                self.assertEqual(email_paths.staging_hits(parts), [])

    def test_default_sender_is_cascade(self):
        from monitor import emailer
        self.assertNotIn("staging", emailer.DEFAULT_FROM.lower())

    def test_marker_detector_catches_a_marked_email(self):
        self.assertTrue(email_paths.staging_hits(["[Staging] Your Cascade sign-in code"]))
