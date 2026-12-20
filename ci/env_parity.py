"""CAS-1576: staging vs production sign-in / email settings parity.

    SUPABASE_PARITY_TOKEN=... python3 -I ci/env_parity.py

Reads each project's auth config through the Supabase Management API (GET /v1/projects/{ref}/config/auth),
the deployed edge function slugs (GET /v1/projects/{ref}/functions) and public.schema_migrations
(POST /v1/projects/{ref}/database/query, read-only select), then prints a table: setting, staging, production,
verdict. Exit 1 if any MUST-MATCH / MUST-DIFFER / migration / function check fails. Unlisted differences are
WARN only, so a newly added setting is noticed without blocking. Read-only: nothing is written to either project.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request

MARKER_RE = re.compile(r"staging", re.I)

STAGING_REF = "oenvezqluwqdwlzfhisc"
PRODUCTION_REF = "ypccfyatejejslzlfrbf"
API = "https://api.supabase.com"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIG_DIR = os.path.join(ROOT, "supabase", "migrations")

MUST_MATCH = [
    "mailer_autoconfirm",              # "Confirm email" (autoconfirm on = confirmation OFF)
    "external_email_enabled",          # email provider enabled
    "mailer_otp_length",
    "mailer_otp_exp",
    "disable_signup",                  # allow new sign-ups
    "mailer_secure_email_change_enabled",
    "smtp_admin_email",                # SMTP sender address
    "rate_limit_email_sent",
]
# every email template subject and body
TEMPLATES = ["confirmation", "magic_link", "invite", "recovery", "email_change", "reauthentication"]
for _t in TEMPLATES:
    MUST_MATCH += ["mailer_subjects_" + _t, "mailer_templates_%s_content" % _t]
# magic link / OTP enabled has no single flag of its own: it is the email provider plus the OTP settings above.

# key -> expected (staging, production); None = just "must differ"
MUST_DIFFER = {
    "site_url": None,
    "uri_allow_list": None,
    "smtp_sender_name": ("Cascade Staging", "Cascade"),
}
STAGING_PREFIX = "[Staging] "
SENDER_NAME = {"staging": "Cascade Staging", "production": "Cascade"}
SECRET_RE = re.compile(r"pass|secret|token|key|jwt|hook", re.I)


def _norm(v):
    return json.dumps(v, sort_keys=True) if not isinstance(v, str) else v


def _show(v, width=28):
    s = "<unset>" if v is None else _norm(v)
    s = s.replace("\n", " ")
    return s if len(s) <= width else s[:width - 1] + "…"


def compare_auth(stg, prod):
    """Return [(setting, staging, production, verdict)] with verdict PASS / FAIL / WARN."""
    rows = []
    for k in MUST_MATCH:
        a, b = stg.get(k), prod.get(k)
        if k.startswith("mailer_subjects_"):  # CAS-2313: staging subject = STAGING_PREFIX + production subject
            ok = isinstance(b, str) and a == STAGING_PREFIX + b
            rows.append((k, a, b, "PASS" if ok else "FAIL (staging must be %r + production subject)" % STAGING_PREFIX))
            continue
        rows.append((k, a, b, "PASS" if _norm(a) == _norm(b) else "FAIL (must match)"))
    for k, expect in MUST_DIFFER.items():
        a, b = stg.get(k), prod.get(k)
        if expect is not None:
            ok = (a, b) == expect
            why = "FAIL (expected %r / %r)" % expect
        else:
            ok = a is not None and b is not None and _norm(a) != _norm(b)
            why = "FAIL (must differ)"
        rows.append((k, a, b, "PASS" if ok else why))
    listed = set(MUST_MATCH) | set(MUST_DIFFER)
    for k in sorted(set(stg) | set(prod)):
        if k in listed or SECRET_RE.search(k):
            continue
        a, b = stg.get(k), prod.get(k)
        if _norm(a) != _norm(b):
            rows.append((k, a, b, "WARN (unlisted setting differs)"))
    return rows


def email_marker_rows(auth, role):
    """CAS-1771: the staging-marker check on one project's auth emails. role "production": no auth email subject or
    body, and not the sender name, may say "staging" (the sender must be exactly "Cascade"). role "staging": the
    inverse - the marker must be present (sender name "Cascade Staging"), which proves the check would catch a swap.
    Returns [(path, "<email>", "<role>", verdict)]."""
    prod = role == "production"
    rows = []
    for t in TEMPLATES:
        for label, key in (("subject", "mailer_subjects_" + t), ("body", "mailer_templates_%s_content" % t)):
            if prod:
                hit = bool(MARKER_RE.search(str(auth.get(key) or "")))
                rows.append(("auth email %s %s" % (t, label), "", role,
                             "FAIL (staging marker in production %s template: %s)" % (label, key) if hit
                             else "PASS (no staging marker)"))
    name = auth.get("smtp_sender_name")
    if prod:
        ok = name == SENDER_NAME["production"]
        rows.append(("auth email sender name", "", role, "PASS (no staging marker)" if ok else
                     "FAIL (production sender name is %r, expected 'Cascade': smtp_sender_name)" % (name,)))
    else:
        ok = name == SENDER_NAME["staging"]
        rows.append(("auth email sender name", "", role, "PASS (staging marker present)" if ok else
                     "FAIL (staging sender name is %r, expected 'Cascade Staging': smtp_sender_name)" % (name,)))
    return rows


def non_auth_marker_rows():
    """CAS-1771: every non-auth email path (monitor/ emails, the send-code-email edge function) rendered with
    production config; any staging marker in subject, sender or body fails. Nothing is sent."""
    sys.path.insert(0, os.path.join(ROOT, "ci"))
    import email_paths
    rows = []
    for name, parts in email_paths.render_all().items():
        bad = email_paths.staging_hits(parts)
        rows.append((name, "", "production", "FAIL (staging marker in production email: %s)" % name if bad
                     else "PASS (no staging marker)"))
    return rows


def compare_sets(name, stg, prod, expected=None):
    """Compare two sets of names; with `expected`, both must equal it."""
    stg, prod = set(stg), set(prod)
    rows = []
    if expected is None:
        ok = stg == prod
        rows.append((name, ",".join(sorted(stg)), ",".join(sorted(prod)),
                     "PASS" if ok else "FAIL (staging-only: %s; production-only: %s)" % (
                         sorted(stg - prod), sorted(prod - stg))))
    else:
        expected = set(expected)
        for label, got in (("staging", stg), ("production", prod)):
            ok = got == expected
            rows.append((name + " " + label, "%d" % len(got), "repo %d" % len(expected),
                         "PASS" if ok else "FAIL (missing: %s; extra: %s)" % (
                             sorted(expected - got), sorted(got - expected))))
    return rows


def repo_migrations():
    return [f.split("_", 1)[0] for f in os.listdir(MIG_DIR) if re.match(r"^\d{4}_.+\.sql$", f)]


class ParityReadError(Exception):
    pass


def api(token, method, path, body=None, project="?"):
    req = urllib.request.Request(API + path, method=method, headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "cascade-env-parity"},
        data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise ParityReadError("%s project: %s %s returned HTTP %s %s" % (project, method, path, e.code, e.reason))
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise ParityReadError("%s project: %s %s failed: %s" % (project, method, path, e))


def fetch(token, ref, project="?"):
    auth = api(token, "GET", "/v1/projects/%s/config/auth" % ref, project=project)
    funcs = {f["slug"] for f in api(token, "GET", "/v1/projects/%s/functions" % ref, project=project)}
    rows = api(token, "POST", "/v1/projects/%s/database/query" % ref,
               {"query": "select version from public.schema_migrations"}, project=project)
    return auth, funcs, {str(r["version"]) for r in rows}


def render(rows):
    w = max(len(r[0]) for r in rows)
    lines = ["%-*s  %-28s  %-28s  %s" % (w, "setting", "staging", "production", "verdict")]
    for k, a, b, v in rows:
        lines.append("%-*s  %-28s  %-28s  %s" % (w, k, _show(a), _show(b), v))
    return "\n".join(lines)


def main():
    token = os.environ.get("SUPABASE_PARITY_TOKEN", "")
    if not token:
        print("env-parity FAIL: SUPABASE_PARITY_TOKEN is not set (read-only token scoped to both Supabase organisations).")
        return 2
    try:
        sa, sf, sm = fetch(token, STAGING_REF, "staging")
        pa, pf, pm = fetch(token, PRODUCTION_REF, "production")
    except ParityReadError as e:
        print("env-parity FAIL: could not read settings - %s. Check that SUPABASE_PARITY_TOKEN has access to this project's organisation." % e)
        return 1
    rows = compare_auth(sa, pa)
    rows += email_marker_rows(pa, "production") + email_marker_rows(sa, "staging") + non_auth_marker_rows()
    rows += compare_sets("edge functions", sf, pf)
    rows += compare_sets("schema_migrations", sm, pm, expected=repo_migrations())
    detail = []
    try:  # CAS-2310: deep schema / function / settings / hosting parity against the written allow-list
        sys.path.insert(0, os.path.join(ROOT, "ci"))
        import env_parity_deep as deep
        allow = deep.load_allow()
        rows += deep.compare_auth_unlisted(sa, pa, allow, set(MUST_MATCH) | set(MUST_DIFFER), SECRET_RE)
        r, detail = deep.deep_rows(api, token, STAGING_REF, PRODUCTION_REF, allow)
        rows += r
        rows += deep.hosting_rows(allow)
    except (ParityReadError, OSError, ValueError) as e:
        print("env-parity FAIL: deep parity could not run - %s" % e)
        return 1
    print(render(rows))
    for d in detail:
        print("\n" + d)
    bad = [r for r in rows if r[3].startswith("FAIL")]
    warn = [r for r in rows if r[3].startswith("WARN")]
    if bad:
        for r in bad:
            print("env-parity FAIL: %s — staging=%s production=%s %s" % (r[0], _show(r[1]), _show(r[2]), r[3]))
        return 1
    print("env-parity: OK (%d checks, %d warnings)" % (len(rows) - len(warn), len(warn)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
