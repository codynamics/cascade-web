import datetime as dt
import os
import unittest

import yaml

from qa import prod_check as pc

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QA = "11111111-1111-1111-1111-111111111111"
C1 = "22222222-2222-2222-2222-222222222222"
NOW = dt.datetime(2026, 11, 24, 12, tzinfo=dt.timezone.utc)


ADMIN_OK = ('<html><body><div id="login"><h1>Cascade Admin</h1><p>Admin sign-in.</p>'
            '<input placeholder="you@example.com"></div><div id="app" class="hide"><main></main></div>'
            '<script>const x = "<table><td>"; </script></body></html>')


def _token(sub):
    import base64
    import json
    enc = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")
    return "%s.%s.sig" % (enc({"alg": "HS256"}), enc({"sub": sub}))


ADM = "33333333-3333-3333-3333-333333333333"


def _admin_ok(path):
    v = path.split("?")[0]
    return 200, {"analytics_admins": '[{"user_id": "%s"}]' % ADM,
                 "admin_members": '[{"user_id": "u1", "events": 5}]',
                 "admin_member_emails": '[{"email": "a@b.co"}]',
                 "admin_member_activity": '[{"feature": "x", "events": 2}]',
                 "admin_cascades": '[{"name": "n"}]'}[v]


class Fake:
    def __init__(self, **kw):
        self.t = 0
        self.d = dict(version={"commit": "abc123"}, files=["0001", "0002"], recorded=["0001", "0002"],
                      published=(NOW - dt.timedelta(hours=3)).isoformat(), fn=200,
                      health={"ok": True}, prefs={"in_app": True, "email_on": True},
                      served="<html>a</html>", built="<html>b</html>", uptime=["success"] * 24,
                      rows=[{"moment": "hits_stream", "pushed_at": "x", "emailed_at": "y"}])
        cf = {"server": "cloudflare", "cf-ray": "1-SYD", "cache-control": "public, max-age=0", "x-frame-options": "DENY"}
        self.d.update(hosting=(dict(cf), {"cache-control": "public, max-age=0", "x-frame-options": "DENY"}))
        self.d.update(admin_page=(200, ADMIN_OK), anon_views={v: (200, "[]") for v in pc.ADMIN_VIEWS},
                      token=_token(QA), qa_read=lambda path: (200, "[]"),
                      admin_token=_token(ADM), admin_read=_admin_ok)
        self.d.update(kw)
        self.sent = []

    def clock(self): return self.t
    def sleep(self, s): self.t += s
    def site_version(self): return self.d["version"]
    def migration_files(self, r): return self.d["files"]
    def recorded_migrations(self): return self.d["recorded"]
    def catalogue_published_at(self): return self.d["published"]

    def hosting_headers(self): return self.d["hosting"]
    def site_index_html(self): return self.d["served"]
    def release_index_html(self, r): return self.d["built"]
    def channel_prefs(self, u): return self.d["prefs"]

    def function_health(self, n, method="OPTIONS"):
        v = self.d["fn"]
        if isinstance(v, dict):
            v = v[n]
        if isinstance(v, Exception):
            raise v
        return v

    def health_json(self): return self.d["health"]
    def uptime_conclusions(self, n): return self.d["uptime"]
    def user_id_for_email(self, e): return C1

    def send_test_alert(self, u):
        self.sent.append(u)
        return "t0"

    def alert_rows(self, u, since): return self.d["rows"]

    # CAS-2207
    def admin_page(self): return self.d["admin_page"]
    def anon_admin_views(self): return self.d["anon_views"]
    def qa_access_token(self): return self.d["token"]

    def qa_read(self, path, token):
        return self.d["qa_read"](path)

    # CAS-2385
    def admin_access_token(self): return self.d["admin_token"]

    def admin_read(self, path, token):
        return self.d["admin_read"](path)


class ProdCheck(unittest.TestCase):
    def test_version(self):
        self.assertTrue(pc.check_version(Fake(), "abc123")[0])
        self.assertFalse(pc.check_version(Fake(), "def456")[0])

    def test_version_pr_path(self):
        ok, msg = pc.check_version(Fake(built="<html>a</html>"), "def456")
        self.assertTrue(ok)
        self.assertIn("PR-path", msg)
        ok, msg = pc.check_version(Fake(), "def456")
        self.assertFalse(ok)
        self.assertIn("STALE", msg)

    def test_catalogue_stamp_formats(self):
        self.assertEqual(pc.catalogue_stamp({"generatedAt": "2026-12-06T14:33:36Z", "count": 1}),
                         "2026-12-06T14:33:36Z")
        self.assertEqual(pc.catalogue_stamp({"generated_at": "2026-01-01T00:00:00Z"}), "2026-01-01T00:00:00Z")
        self.assertIsNone(pc.catalogue_stamp([]))

    def test_functions_405_membership_notifications(self):
        self.assertTrue(pc.check_functions(Fake(fn={"membership-verify": 200, "membership-notifications": 405}))[0])
        self.assertFalse(pc.check_functions(Fake(fn={"membership-verify": 405, "membership-notifications": 200}))[0])
        self.assertFalse(pc.check_functions(Fake(fn={"membership-verify": 200, "membership-notifications": 503}))[0])
        self.assertFalse(pc.check_functions(Fake(fn={"membership-verify": 200, "membership-notifications": 404}))[0])

    def test_alert_all_channels_off_is_setup_error(self):
        f = Fake(prefs={"in_app": False, "email_on": False})
        with self.assertRaises(pc.SetupError):
            pc.check_alert(f, QA)
        self.assertEqual(f.sent, [])

    def test_migrations(self):
        self.assertTrue(pc.check_migrations(Fake(), "x")[0])
        self.assertFalse(pc.check_migrations(Fake(recorded=["0001"]), "x")[0])
        self.assertFalse(pc.check_migrations(Fake(recorded=["0001", "0002", "0003"]), "x")[0])

    def test_catalogue_age(self):
        self.assertTrue(pc.check_catalogue_age(Fake(), NOW)[0])
        old = (NOW - dt.timedelta(hours=31)).isoformat()
        self.assertFalse(pc.check_catalogue_age(Fake(published=old), NOW)[0])
        self.assertFalse(pc.check_catalogue_age(Fake(published=None), NOW)[0])

    def test_functions(self):
        self.assertTrue(pc.check_functions(Fake())[0])
        self.assertFalse(pc.check_functions(Fake(fn=500))[0])
        self.assertFalse(pc.check_functions(Fake(fn=OSError("down")))[0])

    def test_health_uptime(self):
        self.assertTrue(pc.check_health_and_uptime(Fake())[0])
        self.assertFalse(pc.check_health_and_uptime(Fake(health={"ok": False}))[0])
        self.assertFalse(pc.check_health_and_uptime(Fake(uptime=["success"] * 23 + ["failure"]))[0])
        self.assertFalse(pc.check_health_and_uptime(Fake(uptime=["success"] * 5))[0])

    def test_alert_pass_and_fail(self):
        f = Fake()
        self.assertTrue(pc.check_alert(f, QA)[0])
        self.assertEqual(f.sent, [QA])
        self.assertFalse(pc.check_alert(Fake(rows=[]), QA, wait=60, poll=30)[0])
        ok, msg = pc.check_alert(Fake(rows=[{"moment": "hits_stream", "pushed_at": "x"}]), QA, wait=60, poll=30)
        self.assertFalse(ok)
        self.assertIn("email", msg)

    def test_refusals(self):
        for bad in ("", "  ", "not-a-uuid", C1):
            with self.assertRaises(SystemExit):
                pc.check_qa_user(bad, C1)
        self.assertEqual(pc.check_qa_user(QA, C1), QA)

    def test_run_refuses_before_sending_anything(self):
        for bad in ("", C1):
            f = Fake()
            with self.assertRaises(SystemExit):
                pc.run(f, "abc123", bad)
            self.assertEqual(f.sent, [])

    def test_run_exit_codes(self):
        # run() checks the catalogue age against the real clock, so the fake catalogue must be fresh NOW,
        # not relative to the fixed NOW above (that made this test fail for good from 25 Nov 2026).
        fresh = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=3)).isoformat()
        self.assertEqual(pc.run(Fake(published=fresh), "abc123", QA), 0)
        self.assertEqual(pc.run(Fake(published=fresh), "zzz", QA), 1)

    def test_hosting_cloudflare_and_equal(self):
        self.assertTrue(pc.check_hosting(Fake())[0])

    def test_hosting_fails_when_not_cloudflare(self):
        stg = {"cache-control": "public, max-age=0", "x-frame-options": "DENY"}
        ok, detail = pc.check_hosting(Fake(hosting=({"server": "GitHub.com", **stg}, stg)))
        self.assertFalse(ok)
        self.assertIn("Cloudflare", detail)

    def test_hosting_fails_when_headers_differ(self):
        ok, detail = pc.check_hosting(Fake(hosting=({"server": "cloudflare", "cf-ray": "x", "cache-control": "max-age=600"},
                                                    {"cache-control": "public, max-age=0"})))
        self.assertFalse(ok)
        self.assertIn("cache-control", detail)

    def test_admin_signed_out_pass(self):
        ok, msg = pc.check_admin_signed_out(Fake())
        self.assertTrue(ok, msg)

    def test_admin_signed_out_fails_when_data_shown(self):
        for page in (ADMIN_OK.replace(' class="hide"', ""),
                     ADMIN_OK.replace("</main>", "<table><tr><td>a@b.com</td></tr></table></main>"),
                     ADMIN_OK.replace("</main>", '<div class="card"><div class="v">42</div></div></main>'),
                     ADMIN_OK.replace("Admin sign-in.", "")):
            self.assertFalse(pc.check_admin_signed_out(Fake(admin_page=(200, page)))[0], page)
        self.assertFalse(pc.check_admin_signed_out(Fake(admin_page=(500, "")))[0])
        shown = {v: (200, "[]") for v in pc.ADMIN_VIEWS}
        shown["admin_members"] = (200, '[{"user_id": "x"}]')
        self.assertFalse(pc.check_admin_signed_out(Fake(anon_views=shown))[0])
        shown["admin_members"] = (503, "")
        self.assertFalse(pc.check_admin_signed_out(Fake(anon_views=shown))[0])
        shown["admin_members"] = (401, "denied")
        self.assertTrue(pc.check_admin_signed_out(Fake(anon_views=shown))[0])

    def test_admin_signed_out_against_local_fixture(self):
        import http.server
        import threading

        def serve(page):
            class H(http.server.BaseHTTPRequestHandler):
                def do_GET(self):
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html")
                    self.end_headers()
                    self.wfile.write(page.encode())

                def log_message(self, *a):
                    pass
            srv = http.server.HTTPServer(("127.0.0.1", 0), H)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            return srv

        class Live(pc.LiveIO):
            def __init__(self, url):
                self.admin_url = url

            def anon_admin_views(self):
                return {v: (200, "[]") for v in pc.ADMIN_VIEWS}

        bad = ADMIN_OK.replace("</main>", "<table><tr><td>member@example.org</td></tr></table></main>")
        for page, want in ((ADMIN_OK, True), (bad, False)):
            srv = serve(page)
            try:
                io = Live("http://127.0.0.1:%d" % srv.server_address[1])
                self.assertEqual(pc.check_admin_signed_out(io)[0], want)
            finally:
                srv.shutdown()

    def test_admin_nonadmin_refused(self):
        self.assertTrue(pc.check_admin_nonadmin_refused(Fake(), QA)[0])
        with self.assertRaises(pc.Blocked) as cm:
            pc.check_admin_nonadmin_refused(Fake(token=""), QA)
        self.assertIn("PROD_QA_ACCESS_TOKEN", str(cm.exception))
        with self.assertRaises(pc.Blocked):  # expired token: production does not accept it
            pc.check_admin_nonadmin_refused(Fake(qa_read=lambda p: (401, "expired")), QA)
        with self.assertRaises(pc.SetupError):
            pc.check_admin_nonadmin_refused(Fake(token=_token(C1)), QA)
        listed = lambda p: (200, '[{"user_id": "%s"}]' % QA) if p.startswith("analytics_admins") else (200, "[]")
        self.assertFalse(pc.check_admin_nonadmin_refused(Fake(qa_read=listed), QA)[0])
        leaks = lambda p: (200, '[{"user_id": "x"}]') if p.startswith("admin_members") else (200, "[]")
        self.assertFalse(pc.check_admin_nonadmin_refused(Fake(qa_read=leaks), QA)[0])

    def test_admin_signed_in(self):
        rows = {"analytics_admins": '[{"user_id": "%s"}]' % ADM,
                "admin_members": '[{"user_id": "u1", "events": 5}]',
                "admin_member_emails": '[{"email": "a@b.co"}]',
                "admin_member_activity": '[{"feature": "x", "events": 2}]',
                "admin_cascades": '[{"name": "n"}]'}
        read = lambda over=None: (lambda p: (200, {**rows, **(over or {})}[p.split("?")[0]]))
        self.assertTrue(pc.check_admin_signed_in(Fake(admin_read=read()), C1)[0])
        with self.assertRaises(pc.Blocked) as cm:
            pc.check_admin_signed_in(Fake(admin_token=""), C1)
        self.assertIn("PROD_ADMIN_ACCESS_TOKEN", str(cm.exception))
        with self.assertRaises(pc.Blocked):  # expired
            pc.check_admin_signed_in(Fake(admin_read=lambda p: (401, "expired")), C1)
        with self.assertRaises(pc.SetupError):  # lee+c1's token
            pc.check_admin_signed_in(Fake(admin_token=_token(C1)), C1)
        self.assertFalse(pc.check_admin_signed_in(Fake(admin_read=read({"analytics_admins": "[]"})), C1)[0])
        for view, bad in (("admin_members", "[]"), ("admin_members", '[{"user_id": "u", "events": "5"}]'),
                          ("admin_member_emails", '[{"email": ""}]'), ("admin_cascades", "{}"),
                          ("admin_member_activity", '[{"feature": "x", "events": null}]')):
            self.assertFalse(pc.check_admin_signed_in(Fake(admin_read=read({view: bad})), C1)[0], (view, bad))
        down = lambda p: (200, rows["analytics_admins"]) if p.startswith("analytics_admins") else (500, "")
        self.assertFalse(pc.check_admin_signed_in(Fake(admin_read=down), C1)[0])

    def test_admin_signed_in_blocked_is_never_pass(self):
        import contextlib
        import io as _io
        fresh = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=3)).isoformat()
        out = _io.StringIO()
        with contextlib.redirect_stdout(out):
            pc.run(Fake(published=fresh, admin_token=""), "abc123", QA)
        self.assertIn("BLOCKED admin-signed-in", out.getvalue())
        self.assertNotIn("PASS admin-signed-in", out.getvalue())

    def test_blocked_is_never_pass(self):
        import contextlib
        import io as _io
        fresh = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=3)).isoformat()
        out = _io.StringIO()
        with contextlib.redirect_stdout(out):
            code = pc.run(Fake(published=fresh, token=""), "abc123", QA)
        self.assertEqual(code, 1)
        self.assertIn("BLOCKED admin-nonadmin-refused", out.getvalue())
        self.assertNotIn("PASS admin-nonadmin-refused", out.getvalue())

    def test_workflow_passes_the_qa_token_secret(self):
        with open(os.path.join(ROOT, ".github", "workflows", "prod-check.yml"), encoding="utf-8") as fh:
            self.assertIn("secrets.PROD_QA_ACCESS_TOKEN", fh.read())

    def test_workflow_passes_the_admin_token_secret(self):
        with open(os.path.join(ROOT, ".github", "workflows", "prod-check.yml"), encoding="utf-8") as fh:
            self.assertIn("PROD_ADMIN_ACCESS_TOKEN: ${{ secrets.PROD_ADMIN_ACCESS_TOKEN }}", fh.read())

    def test_admin_token_read_from_environment(self):
        base = {"SUPABASE_URL": "https://%s.supabase.co" % pc.PROD_REF, "SUPABASE_SERVICE_ROLE_KEY": "k"}
        self.assertEqual(pc.LiveIO(env={**base, "PROD_ADMIN_ACCESS_TOKEN": " tok "}).admin_token, "tok")
        self.assertEqual(pc.LiveIO(env=base).admin_token, "")

    def test_workflow_only_dispatch(self):
        path = os.path.join(ROOT, ".github", "workflows", "prod-check.yml")
        with open(path, encoding="utf-8") as fh:
            wf = yaml.safe_load(fh)
        trig = wf.get("on", wf.get(True))
        self.assertEqual(list(trig), ["workflow_dispatch"])
        self.assertEqual(wf["jobs"]["prod-check"]["environment"], "production")


if __name__ == "__main__":
    unittest.main()
