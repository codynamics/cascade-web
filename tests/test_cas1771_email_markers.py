"""CAS-1771: the production check fails if any production email carries a staging marker; the inverse holds for staging."""
import importlib.util, os, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("env_parity", os.path.join(ROOT, "ci", "env_parity.py"))
ep = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ep)


def auth(sender, **over):
    a = {"smtp_sender_name": sender}
    for t in ep.TEMPLATES:
        a["mailer_subjects_" + t] = "Your Cascade sign-in code"
        a["mailer_templates_%s_content" % t] = "<p>{{ .Token }}</p>"
    a.update(over)
    return a


def bad(rows):
    return [r for r in rows if r[3].startswith("FAIL")]


class Markers(unittest.TestCase):
    def test_clean_production_passes_and_lists_every_path(self):
        rows = ep.email_marker_rows(auth("Cascade"), "production")
        self.assertEqual(bad(rows), [])
        self.assertEqual(len(rows), 2 * len(ep.TEMPLATES) + 1)
        self.assertTrue(all("no staging marker" in r[3] for r in rows))

    def test_staging_config_substituted_for_production_fails_naming_the_template(self):
        stg = auth("Cascade Staging", mailer_subjects_magic_link="[Staging] Your Cascade sign-in code")
        failed = bad(ep.email_marker_rows(stg, "production"))
        text = " ".join(r[3] for r in failed)
        self.assertIn("mailer_subjects_magic_link", text)
        self.assertIn("smtp_sender_name", text)

    def test_marker_in_a_body_is_case_insensitive(self):
        failed = bad(ep.email_marker_rows(auth("Cascade", mailer_templates_recovery_content="<b>STAGING</b>"), "production"))
        self.assertEqual([r[0] for r in failed], ["auth email recovery body"])

    def test_staging_must_carry_the_marker(self):
        self.assertEqual(bad(ep.email_marker_rows(auth("Cascade Staging"), "staging")), [])
        self.assertTrue(bad(ep.email_marker_rows(auth("Cascade"), "staging")))

    def test_every_non_auth_email_path_is_clean(self):
        rows = ep.non_auth_marker_rows()
        self.assertGreaterEqual(len(rows), 8)
        self.assertEqual(bad(rows), [])


if __name__ == "__main__":
    unittest.main()
