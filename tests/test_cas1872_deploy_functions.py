"""CAS-1872: deploy-functions.yml / config.toml plumbing for the code watch."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WF = (ROOT / ".github/workflows/deploy-functions.yml").read_text(encoding="utf-8")
CFG = (ROOT / "supabase/config.toml").read_text(encoding="utf-8")

FUNCTIONS = ["membership-verify", "membership-notifications", "alert-answer",
             "send-code-email", "code-watchdog", "resend-events"]
REQUIRED = ["RESEND_API_KEY", "CASCADE_EMAIL_FROM", "CASCADE_ALERT_TO", "APNS_KEY_ID",
            "APNS_TEAM_ID", "APNS_AUTH_KEY", "APNS_BUNDLE_ID"]
OPTIONAL = ["CASCADE_AUTH_FROM", "CODE_WATCH_EXCLUDE", "SEND_EMAIL_HOOK_SECRET", "RESEND_WEBHOOK_SECRET"]


def _steps():
    return re.split(r"(?m)^      - ", WF)[1:]


def _step(fragment):
    for p in _steps():
        if fragment in p.splitlines()[0]:
            return p
    raise AssertionError("no step named like " + fragment)


def _run_blocks():
    out = []
    for step in _steps():
        m = re.search(r"(?ms)^        run: \|\n(.*)\Z", step)
        if m:
            out.append(m.group(1))
    return out


class DeployFunctionsWorkflow(unittest.TestCase):
    def test_deploy_loop_names_all_six_functions(self):
        loop = re.search(r"for fn in ([^;\n]+); do", WF).group(1).split()
        self.assertEqual(sorted(loop), sorted(FUNCTIONS))

    def test_secrets_set_step_before_deploy(self):
        step = _step("Set function secrets")
        self.assertIn("supabase secrets set", step)
        for n in REQUIRED + OPTIONAL:
            self.assertIn(n, step)
        self.assertIn("::error::", step)
        self.assertIn('supabase secrets set --project-ref "$SUPABASE_PROJECT_REF" --yes', step)
        self.assertLess(WF.index("supabase secrets set"), WF.index("supabase functions deploy"))

    def test_no_run_line_echoes_a_secret(self):
        blocks = _run_blocks()
        self.assertTrue(blocks)
        for block in blocks:
            self.assertNotIn("secrets.", block)
            for line in block.splitlines():
                if re.match(r"\s*(echo|printf|cat)\b", line) and "::error::" not in line:
                    self.fail("echoing line in run: " + line)

    def test_vault_step(self):
        step = _step("Vault")
        for t in ("project_url", "service_role_key", "vault.update_secret", "vault.create_secret",
                  "SUPABASE_DB_URL", "SUPABASE_SERVICE_ROLE_KEY", "psql"):
            self.assertIn(t, step)
        # CAS-2334: CASE can't mix void (update_secret) and uuid (create_secret)
        self.assertNotRegex(step.lower(), r"\bcase\b")
        self.assertIn("vault.update_secret(id,", step)
        self.assertIn("where not exists", step)

    def test_workflow_dispatch_is_only_trigger(self):
        on = re.search(r"(?ms)^on:\n(.*?)^\S", WF).group(1)
        self.assertEqual(re.findall(r"(?m)^  (\w+):", on), ["workflow_dispatch"])


class ConfigToml(unittest.TestCase):
    def _section(self, fn):
        m = re.search(r"(?ms)^\[functions\." + re.escape(fn) + r"\]\n(.*?)(?=^\[|\Z)", CFG)
        return m.group(1) if m else None

    def test_signature_authed_functions_skip_jwt(self):
        for fn in ("send-code-email", "resend-events"):
            self.assertRegex(self._section(fn) or "", r"(?m)^verify_jwt\s*=\s*false\s*$")

    def test_watchdog_keeps_default_jwt(self):
        sec = self._section("code-watchdog")
        self.assertTrue(sec is None or "verify_jwt = false" not in sec)


if __name__ == "__main__":
    unittest.main()
