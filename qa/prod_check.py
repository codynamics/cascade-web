"""CAS-1552: post-production check. Read-only except ONE targeted hits_stream test alert to --qa-user.

Never touches lee+c1 or a real member: --qa-user is refused when empty, not a uuid, or the id of
lee+c1@codynamics.com.au. Every check prints one line, PASS or FAIL; exit 1 if any FAIL.
All I/O goes through an `io` object (see LiveIO) so tests drive it with fakes.
"""
import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://cascademovies.com"
PROD_REF = "ypccfyatejejslzlfrbf"
BLOCKED_EMAIL = "lee+c1@codynamics.com.au"
# CAS-2047: per-function probe. Each entry is (HTTP method, statuses that prove the function is deployed and
# up). Any 5xx, a 404 "function not found", or no answer is a FAIL because it is never in the accepted set.
#   membership-verify        OPTIONS -> any 2xx (CORS preflight handled).
#   membership-notifications OPTIONS -> 2xx or 405 (the function only serves POST and answers 405 to a
#                            preflight; a 405 still comes from the running function, not the gateway's 404).
FUNCTIONS = {
    "membership-verify": ("OPTIONS", range(200, 300)),
    "membership-notifications": ("OPTIONS", tuple(range(200, 300)) + (405,)),
}
# CAS-2207: the admin site (code in the separate repo codynamics/cascade-admin; this repo only looks at it from
# outside, read-only). Override with --admin-url / CASCADE_ADMIN_URL to point the page check at a local fixture.
ADMIN_SITE = "https://cascade-admin.pages.dev"
ADMIN_VIEWS = ("admin_members", "admin_member_emails", "admin_cascades")
ADMIN_TOKEN_SECRET = "PROD_QA_ACCESS_TOKEN"
# CAS-2385: access token for a production ADMIN account (ADMIN-005); absent = BLOCKED, never PASS
ADMIN_SIGNIN_SECRET = "PROD_ADMIN_ACCESS_TOKEN"
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
# CAS-2312: production is Cloudflare Pages (project cascade-production), served exactly like staging.
STAGING_SITE = "https://cascade-web-3x1.pages.dev"
HOSTING_HEADERS = ("content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy",
                   "permissions-policy", "cross-origin-opener-policy", "strict-transport-security", "cache-control")
MAX_CATALOGUE_HOURS = 30
ALERT_WAIT_SECONDS = 600
UPTIME_RUNS = 24


def catalogue_stamp(cat):
    """CAS-2047: the publish time in catalogue.json. Current format (CAS-2019) is a manifest with
    `generatedAt`; the old dict shape used `generated_at`."""
    if isinstance(cat, dict):
        return cat.get("generatedAt") or cat.get("generated_at")
    return None


def check_qa_user(qa_user, blocked_id):
    """Fail closed: empty, malformed, or lee+c1's id all refuse."""
    qa_user = (qa_user or "").strip()
    if not qa_user:
        raise SystemExit("prod-check: qa_user is empty - refusing to run.")
    if not UUID_RE.match(qa_user):
        raise SystemExit("prod-check: qa_user %r is not a uuid - refusing to run." % qa_user)
    if blocked_id and qa_user.lower() == str(blocked_id).lower():
        raise SystemExit("prod-check: qa_user is the user id of %s - refusing to run." % BLOCKED_EMAIL)
    return qa_user


def check_hosting(io):
    """CAS-2312: production must be served by Cloudflare, with the same security headers and cache-control
    as staging. Allow-listed differences come from ci/env_parity_allow.json "hosting" (same as env-parity)."""
    prod, stg = io.hosting_headers()
    prod = {k.lower(): v for k, v in prod.items()}
    stg = {k.lower(): v for k, v in stg.items()}
    problems = []
    if "cloudflare" not in (prod.get("server") or "").lower() and not prod.get("cf-ray"):
        problems.append("not served by Cloudflare (server=%r, no cf-ray)" % prod.get("server"))
    try:
        with open(os.path.join(ROOT, "ci", "env_parity_allow.json"), encoding="utf-8") as fh:
            allowed = json.load(fh).get("hosting", {})
    except OSError:
        allowed = {}
    for h in HOSTING_HEADERS:
        if prod.get(h) != stg.get(h) and h not in allowed and ("/ " + h) not in allowed:
            problems.append("%s differs (staging=%r production=%r)" % (h, stg.get(h), prod.get(h)))
    if problems:
        return False, "; ".join(problems)
    return True, "served by Cloudflare; %d headers equal staging's" % len(HOSTING_HEADERS)


def check_version(io, release):
    got = (io.site_version() or {}).get("commit") or ""
    ok = bool(release) and bool(got) and (got.startswith(release) or release.startswith(got))
    base = "version.json commit %s vs release %s" % (got or "?", release or "?")
    if ok or not release:
        return ok, base
    # CAS-2047: a PR-path release never runs the production stamp step, so the stamp can lag while the site
    # is current. Compare the served index.html with the release's; identical = PR-path, not stale.
    try:
        served, built = io.site_index_html(), io.release_index_html(release)
    except Exception as e:
        return False, "%s; could not compare index.html (%s)" % (base, e)
    if served is not None and served == built:
        return True, "stamp not updated (PR-path release); served index.html matches release; " + base
    return False, "STALE SITE: %s; served index.html differs from release" % base


def check_migrations(io, release):
    want = sorted(io.migration_files(release))
    have = sorted(io.recorded_migrations())
    missing = [w for w in want if w not in have]
    extra = [h for h in have if h not in want]
    return (not missing and not extra), "%d file(s), %d recorded, missing %s, extra %s" % (
        len(want), len(have), missing or "none", extra or "none")


def check_catalogue_age(io, now=None):
    stamp = io.catalogue_published_at()
    if not stamp:
        return False, "no catalogue timestamp"
    now = now or dt.datetime.now(dt.timezone.utc)
    t = dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if t.tzinfo is None:
        t = t.replace(tzinfo=dt.timezone.utc)
    hours = (now - t).total_seconds() / 3600
    return hours < MAX_CATALOGUE_HOURS, "catalogue %.1fh old (limit %dh)" % (hours, MAX_CATALOGUE_HOURS)


def check_functions(io):
    bad = []
    for name, (method, accepted) in FUNCTIONS.items():
        try:
            status = io.function_health(name, method)
        except Exception as e:  # a network error is a FAIL, not a crash
            status = "error %s" % e
        if not (isinstance(status, int) and status in accepted):
            bad.append("%s=%s" % (name, status))
    return not bad, "edge functions %s" % (", ".join(bad) if bad else "answer OK")


def check_health_and_uptime(io):
    health = io.health_json() or {}
    runs = io.uptime_conclusions(UPTIME_RUNS) or []
    bad_runs = [r for r in runs if r != "success"]
    ok = bool(health.get("ok")) and len(runs) >= UPTIME_RUNS and not bad_runs
    return ok, "health.json ok=%s, %d of last %d uptime run(s) fetched, %d not green" % (
        health.get("ok"), len(runs), UPTIME_RUNS, len(bad_runs))


class SetupError(Exception):
    """The check's own setup is wrong (not a release defect)."""


class Blocked(Exception):
    """The check could not run because something it needs is absent. Reported BLOCKED, never PASS."""


def _data_rows(status, body):
    """(status, body) of a REST read -> number of rows shown, or None when the answer is not a row list."""
    if status != 200:
        return None
    try:
        data = json.loads(body)
    except ValueError:
        return None
    return len(data) if isinstance(data, list) else None


def _refused(status, body):
    """True when a read showed nothing: 401/403/404, or 200 with zero rows. Anything else is not a clear refusal."""
    if status in (401, 403, 404):
        return True
    return _data_rows(status, body) == 0


def check_admin_signed_out(io):
    """ADMIN-008. Covers ad-signin (the page loads and shows its sign-in step) and ad-members (member data is
    not shown to a signed-out visitor, in the served page and from the member views as anon). It does not look
    at the Dashboard, Movie data or System health tabs."""
    status, html = io.admin_page()
    if status != 200:
        return False, "admin site answered %s, not 200" % status
    body = re.sub(r"<script\b.*?</script>|<style\b.*?</style>", "", html, flags=re.S | re.I)
    problems = []
    if 'id="login"' not in body or "Admin sign-in" not in body:
        problems.append("no sign-in step in the page")
    if not re.search(r'<div[^>]*\bid="app"[^>]*\bclass="[^"]*\bhide\b', body):
        problems.append("the signed-in area is not hidden")
    emails = [e for e in EMAIL_RE.findall(body) if e.lower() != "you@example.com"]
    if emails:
        problems.append("the page shows %d email address(es)" % len(emails))
    if re.search(r"<td\b", body):
        problems.append("the page shows table rows")
    if re.search(r'class="v"[^>]*>\s*\d', body):
        problems.append("the page shows a figure")
    shown = []
    for view, (st, text) in sorted(io.anon_admin_views().items()):
        if not _refused(st, text):
            shown.append("%s=%s" % (view, "%s rows" % _data_rows(st, text) if _data_rows(st, text) else "status %s" % st))
    if shown:
        problems.append("anon read of member views not refused: " + ", ".join(shown))
    if problems:
        return False, "; ".join(problems)
    return True, "admin site loads, shows its sign-in step, shows no member data or figures; %d member views give anon nothing" % len(ADMIN_VIEWS)


def _jwt_sub(token):
    import base64
    try:
        part = token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))).get("sub")
    except Exception:
        return None


def check_admin_nonadmin_refused(io, qa_user):
    """ADMIN-009. Covers ad-signin only: the production QA account (not an admin) is not in analytics_admins and
    the admin member views give it no rows. Needs the secret PROD_QA_ACCESS_TOKEN (an access token for that
    account); without it the case is Blocked."""
    token = io.qa_access_token()
    if not token:
        raise Blocked("%s is not set; cannot sign in as the production QA account" % ADMIN_TOKEN_SECRET)
    if _jwt_sub(token) != qa_user:
        raise SetupError("%s is not an access token for the QA user %s" % (ADMIN_TOKEN_SECRET, qa_user))
    st, text = io.qa_read("analytics_admins?select=user_id&user_id=eq.%s" % qa_user, token)
    if _data_rows(st, text) is None:
        raise Blocked("%s was not accepted by production (status %s); it may have expired" % (ADMIN_TOKEN_SECRET, st))
    if _data_rows(st, text):
        return False, "the QA account IS listed in analytics_admins - it must not be an admin"
    shown = []
    for view in ADMIN_VIEWS:
        st, text = io.qa_read("%s?select=*&limit=1" % view, token)
        if not _refused(st, text):
            shown.append("%s=%s" % (view, "%s rows" % _data_rows(st, text) if _data_rows(st, text) else "status %s" % st))
    if shown:
        return False, "non-admin QA account was not refused: " + ", ".join(shown)
    return True, "QA account is not an admin and the admin member views give it no rows"


def _jwt_claims(token):
    import base64
    try:
        part = token.split(".")[1]
        c = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        return c if isinstance(c, dict) else {}
    except Exception:
        return {}


def _rows(status, body):
    """Parsed row list of a 200 REST read, else None."""
    if status != 200:
        return None
    try:
        data = json.loads(body)
    except ValueError:
        return None
    return data if isinstance(data, list) else None


def _numeric(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def check_admin_signed_in(io, blocked_id):
    """ADMIN-005. Read-only. Covers ad-dashboard (admin_member_activity event counts), ad-members (admin_members
    and admin_member_emails) and ad-moviedata (admin_cascades): with an ADMIN account's access token each read
    returns rows with the figures the admin tabs show. It does not drive the admin site's own screens and does
    not look at System health or the site/database version (ad-health, ad-compat). Needs the secret
    PROD_ADMIN_ACCESS_TOKEN; without it the case is Blocked, never Pass."""
    token = io.admin_access_token()
    if not token:
        raise Blocked("%s is not set; cannot sign in as a production admin" % ADMIN_SIGNIN_SECRET)
    claims = _jwt_claims(token)
    sub = claims.get("sub")
    if not sub or not UUID_RE.match(str(sub)):
        raise SetupError("%s is not an access token (no user id in it)" % ADMIN_SIGNIN_SECRET)
    if str(claims.get("email") or "").lower() == BLOCKED_EMAIL or (blocked_id and str(sub).lower() == str(blocked_id).lower()):
        raise SetupError("%s is the token of %s - refusing to use it" % (ADMIN_SIGNIN_SECRET, BLOCKED_EMAIL))
    st, text = io.admin_read("analytics_admins?select=user_id&user_id=eq.%s" % sub, token)
    listed = _rows(st, text)
    if listed is None:
        raise Blocked("%s was not accepted by production (status %s); it may have expired" % (ADMIN_SIGNIN_SECRET, st))
    if not listed:
        return False, "the account in %s is not listed in analytics_admins - it must be an admin" % ADMIN_SIGNIN_SECRET
    problems, seen = [], []
    # (view, area, a field that must be present and numeric (None = no numeric field), a field that must be non-empty text)
    for view, area, num, text_field in (
            ("admin_members", "ad-members", "events", "user_id"),
            ("admin_member_emails", "ad-members", None, "email"),
            ("admin_member_activity", "ad-dashboard", "events", "feature"),
            ("admin_cascades", "ad-moviedata", None, "name")):
        st, body = io.admin_read("%s?select=*&limit=5" % view, token)
        rows = _rows(st, body)
        if rows is None:
            problems.append("%s: error state (status %s)" % (view, st))
        elif not rows:
            problems.append("%s: no rows" % view)
        elif any(not (isinstance(r, dict) and str(r.get(text_field) or "").strip()) for r in rows):
            problems.append("%s: a row has an empty %s" % (view, text_field))
        elif num and any(not _numeric(r.get(num)) for r in rows):
            problems.append("%s: %s is not a number" % (view, num))
        else:
            seen.append("%s(%s)" % (view, area))
    if problems:
        return False, "; ".join(problems)
    return True, "admin token is in analytics_admins and reads show figures: " + ", ".join(seen)


def check_alert(io, qa_user, wait=ALERT_WAIT_SECONDS, poll=30):
    """One hits_stream test alert to qa_user only; ledger row, push stamp and email stamp within `wait` s."""
    prefs = io.channel_prefs(qa_user) or {}
    if not prefs.get("in_app") and not prefs.get("email_on"):
        raise SetupError("QA user has every channel off (in-app and email); turn one on - no alert sent")
    armed = io.send_test_alert(qa_user)
    deadline = io.clock() + wait
    row = None
    while True:
        rows = [r for r in io.alert_rows(qa_user, armed) if r.get("moment") == "hits_stream"]
        row = rows[0] if rows else None
        if row and row.get("pushed_at") and row.get("emailed_at"):
            return True, "ledger row, push and email recorded"
        if io.clock() >= deadline:
            break
        io.sleep(poll)
    if not row:
        return False, "no ledger row within %ds" % wait
    missing = [n for n, c in (("push", "pushed_at"), ("email", "emailed_at")) if not row.get(c)]
    return False, "ledger row present, missing %s within %ds" % (" and ".join(missing), wait)


def run(io, release, qa_user):
    blocked_id = io.user_id_for_email(BLOCKED_EMAIL)
    qa_user = check_qa_user(qa_user, blocked_id)
    checks = [
        ("hosting", lambda: check_hosting(io)),
        ("version", lambda: check_version(io, release)),
        ("migrations", lambda: check_migrations(io, release)),
        ("catalogue-age", lambda: check_catalogue_age(io)),
        ("edge-functions", lambda: check_functions(io)),
        ("health-and-uptime", lambda: check_health_and_uptime(io)),
        ("admin-signed-out", lambda: check_admin_signed_out(io)),
        ("admin-nonadmin-refused", lambda: check_admin_nonadmin_refused(io, qa_user)),
        ("admin-signed-in", lambda: check_admin_signed_in(io, blocked_id)),
        ("test-alert", lambda: check_alert(io, qa_user)),
    ]
    failed = 0
    for name, fn in checks:
        try:
            ok, detail = fn()
        except SetupError as e:
            print("SETUP-ERROR %s - %s" % (name, e))
            failed += 1
            continue
        except Blocked as e:
            print("BLOCKED %s - %s" % (name, e))
            failed += 1
            continue
        except Exception as e:
            ok, detail = False, "error: %s" % e
        print("%s %s - %s" % ("PASS" if ok else "FAIL", name, detail))
        failed += 0 if ok else 1
    return 1 if failed else 0


class LiveIO:
    def __init__(self, env=os.environ):
        self.url = env["SUPABASE_URL"].rstrip("/")
        if PROD_REF not in self.url:
            raise SystemExit("prod-check: SUPABASE_URL is not the production project (%s)." % PROD_REF)
        self.key = env["SUPABASE_SERVICE_ROLE_KEY"]
        self.gh = env.get("GITHUB_TOKEN", "")
        self.repo = env.get("GITHUB_REPOSITORY", "LCP2/cascade-web")
        self.clock, self.sleep = time.time, time.sleep
        self.out_dir = os.path.join(env.get("RUNNER_TEMP", "/tmp"), "prod-check")
        self.admin_url = (env.get("CASCADE_ADMIN_URL") or ADMIN_SITE).rstrip("/")
        self.qa_token = (env.get("PROD_QA_ACCESS_TOKEN") or "").strip()
        self.admin_token = (env.get(ADMIN_SIGNIN_SECRET) or "").strip()

    def _fetch(self, url, headers=None, method="GET", timeout=30):
        # CAS-2207: the admin site's host refuses urllib's default agent string (403), so name the check.
        req = urllib.request.Request(url, headers={"User-Agent": "cascade-prod-check", **(headers or {})}, method=method)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8")

    def _auth(self):
        return {"apikey": self.key, "Authorization": "Bearer " + self.key}

    def _rest(self, path):
        return json.loads(self._fetch(self.url + path, self._auth())[1])

    def _status(self, url, headers=None):
        """GET -> (status, body); an HTTP error status is an answer, not an exception."""
        try:
            return self._fetch(url, headers)
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")

    def admin_page(self):
        return self._status(self.admin_url + "/")

    def _anon_key(self):
        cfg = self._fetch(SITE + "/config.js")[1]
        at = cfg.find(PROD_REF)
        m = re.search(r'SUPABASE_ANON_KEY\s*:\s*"([^"]+)"', cfg[at:] if at >= 0 else cfg)
        if not m:
            raise RuntimeError("no production anon key in config.js")
        return m.group(1)

    def anon_admin_views(self):
        key = self._anon_key()
        h = {"apikey": key, "Authorization": "Bearer " + key}
        return {v: self._status("%s/rest/v1/%s?select=*&limit=1" % (self.url, v), h) for v in ADMIN_VIEWS}

    def qa_access_token(self):
        return self.qa_token

    def admin_access_token(self):
        return self.admin_token

    def admin_read(self, path, token):
        return self.qa_read(path, token)  # a GET only; never a write

    def qa_read(self, path, token):
        return self._status("%s/rest/v1/%s" % (self.url, path), {"apikey": self._anon_key(), "Authorization": "Bearer " + token})

    def site_version(self):
        return json.loads(self._fetch(SITE + "/version.json")[1])

    def migration_files(self, release):
        out = subprocess.run(["git", "ls-tree", "--name-only", release, "supabase/migrations/"],
                             capture_output=True, text=True, cwd=ROOT, check=True).stdout
        names = [os.path.basename(p) for p in out.split()]
        return [n[:4] for n in names if re.match(r"^\d{4}_.+\.sql$", n)]

    def recorded_migrations(self):
        return [r["version"] for r in self._rest("/rest/v1/schema_migrations?select=version&order=version.asc")]

    def catalogue_published_at(self):
        v = self.site_version() or {}
        if v.get("catalogue_published_at"):
            return v["catalogue_published_at"]
        cat = json.loads(self._fetch(SITE + "/catalogue.json")[1])
        return catalogue_stamp(cat)

    def hosting_headers(self):
        out = []
        for base in (SITE, STAGING_SITE):
            req = urllib.request.Request(base + "/", headers={"User-Agent": "cascade-prod-check"})
            with urllib.request.urlopen(req, timeout=30) as r:
                out.append({k.lower(): v for k, v in r.getheaders()})
        return out[0], out[1]

    def site_index_html(self):
        return self._fetch(SITE + "/index.html")[1]

    def release_index_html(self, release):
        return subprocess.run(["git", "show", "%s:index.html" % release], capture_output=True, text=True,
                              encoding="utf-8", cwd=ROOT, check=True).stdout

    def channel_prefs(self, qa_user):
        rows = self._rest("/rest/v1/notify_prefs?select=in_app,email_on&user_id=eq.%s" % qa_user)
        row = rows[0] if rows else {}
        # No row = the app defaults (in-app on, email off), same as monitor.matching.PREFS_DEFAULT.
        return {"in_app": row.get("in_app", True) is not False, "email_on": bool(row.get("email_on"))}

    def function_health(self, name, method="OPTIONS"):
        try:
            return self._fetch("%s/functions/v1/%s" % (self.url, name), {"apikey": self.key}, method)[0]
        except urllib.error.HTTPError as e:
            return e.code

    def health_json(self):
        with open(os.path.join(ROOT, "state", "health.json"), encoding="utf-8") as fh:
            return json.load(fh)

    def uptime_conclusions(self, n):
        h = {"Authorization": "Bearer " + self.gh, "Accept": "application/vnd.github+json"}
        u = "https://api.github.com/repos/%s/actions/workflows/uptime.yml/runs?per_page=%d&status=completed" % (self.repo, n)
        return [r.get("conclusion") for r in json.loads(self._fetch(u, h)[1]).get("workflow_runs", [])]

    def user_id_for_email(self, email):
        page = 1
        while True:
            body = json.loads(self._fetch("%s/auth/v1/admin/users?page=%d&per_page=200" % (self.url, page),
                                          self._auth())[1])
            users = body.get("users", []) if isinstance(body, dict) else body
            for u in users:
                if (u.get("email") or "").lower() == email.lower():
                    return u["id"]
            if len(users) < 200:
                return None
            page += 1

    def send_test_alert(self, qa_user):
        armed = dt.datetime.now(dt.timezone.utc).isoformat()
        day = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
        os.makedirs(self.out_dir, exist_ok=True)
        base = ["--target-user", qa_user]
        subprocess.run([sys.executable, "-m", "monitor.notify_test", "--scenario", "hits_stream", *base,
                        "--date", day, "--out-dir", self.out_dir], cwd=ROOT, check=True)
        subprocess.run([sys.executable, "-m", "monitor", "--today", os.path.join(self.out_dir, "today.json"),
                        "--yesterday", os.path.join(self.out_dir, "yesterday.json"), "--date", day, *base],
                       cwd=ROOT, check=True)
        return armed

    def alert_rows(self, qa_user, since):
        return self._rest("/rest/v1/notifications?select=moment,pushed_at,emailed_at,found_at&user_id=eq.%s"
                          "&found_at=gte.%s&order=found_at.asc" % (qa_user, urllib.parse.quote(since)))


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--release", required=True, help="commit that was released")
    p.add_argument("--qa-user", default="", help="production QA account user id (uuid)")
    p.add_argument("--admin-url", default="", help="admin site address (default %s); point at a local fixture to test" % ADMIN_SITE)
    a = p.parse_args(argv)
    io = LiveIO()
    if a.admin_url:
        io.admin_url = a.admin_url.rstrip("/")
    return run(io, a.release, a.qa_user)


if __name__ == "__main__":
    sys.exit(main())
