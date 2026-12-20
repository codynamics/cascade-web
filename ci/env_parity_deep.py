"""CAS-2310: deep staging-vs-production parity. Pure compare functions + read-only fetchers.

Compares (a) every public function (name + whitespace-normalised body hash), (b) columns with type/default/nullability,
(c) RLS policies, (d) triggers, (e) extensions, (f) edge function hashes, (g) auth settings not already covered by
ci/env_parity.py, and (h) hosting response headers + cache-control for / and the main JS bundle.
Anything that differs and is not in ci/env_parity_allow.json (each entry carries a reason) is a FAIL. On a function or
default difference both sides' full definitions are printed so a migration can be written from CI output.
Read-only: nothing is written to either project or host.
"""
import hashlib
import json
import os
import re
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ALLOW_PATH = os.path.join(ROOT, "ci", "env_parity_allow.json")
HOSTS = {"production": "https://cascademovies.com", "staging": "https://cascade-web-3x1.pages.dev"}
HEADERS = ["content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy",
           "permissions-policy", "cross-origin-opener-policy", "strict-transport-security", "cache-control"]

SQL = {
    "functions": "select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, "
                 "pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
                 "where n.nspname='public' order by 1,2",
    "columns": "select table_name||'.'||column_name as name, data_type||' null='||is_nullable||' default='||"
               "coalesce(column_default,'<none>') as def from information_schema.columns "
               "where table_schema='public' order by 1",
    "policies": "select tablename||'.'||policyname as name, cmd||' roles='||roles::text||' using='||"
                "coalesce(qual,'')||' check='||coalesce(with_check,'') as def from pg_policies "
                "where schemaname='public' order by 1",
    "triggers": "select c.relname||'.'||t.tgname as name, pg_get_triggerdef(t.oid) as def from pg_trigger t "
                "join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace "
                "where n.nspname='public' and not t.tgisinternal order by 1",
    "extensions": "select extname as name, extversion as def from pg_extension order by 1",
}


def norm_ws(s):
    return re.sub(r"\s+", "", s or "")


def digest(s):
    return hashlib.sha256(norm_ws(s).encode()).hexdigest()[:12]


def load_allow(path=ALLOW_PATH):
    """{"category": {"name": "reason"}} ; every entry must carry a non-empty reason."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    for cat, items in data.items():
        if cat.startswith("_"):
            continue
        for name, reason in items.items():
            if not str(reason).strip():
                raise ValueError("allow-list entry %s/%s has no reason" % (cat, name))
    return data


def compare_defs(category, stg, prod, allow):
    """stg/prod: {name: definition text}. Returns (rows, detail_lines). Whitespace-insensitive."""
    allowed = allow.get(category, {})
    rows, detail = [], []
    for name in sorted(set(stg) | set(prod)):
        a, b = stg.get(name), prod.get(name)
        if a is not None and b is not None and norm_ws(a) == norm_ws(b):
            continue
        what = ("only on production" if a is None else "only on staging" if b is None else
                "definitions differ (hash %s vs %s)" % (digest(a), digest(b)))
        if name in allowed:
            rows.append(("%s %s" % (category, name), "", "", "PASS (allowed: %s)" % allowed[name]))
            continue
        rows.append(("%s %s" % (category, name), "" if a is None else "present", "" if b is None else "present",
                     "FAIL (%s)" % what))
        detail.append("--- %s %s: %s\n[staging]\n%s\n[production]\n%s" % (
            category, name, what, a if a is not None else "<absent>", b if b is not None else "<absent>"))
    if not rows:
        rows.append((category, str(len(stg)), str(len(prod)), "PASS"))
    return rows, detail


def compare_auth_unlisted(stg, prod, allow, covered, secret_re):
    """Every auth setting not already judged by env_parity.compare_auth must match unless allow-listed."""
    allowed = allow.get("auth", {})
    rows = []
    for k in sorted(set(stg) | set(prod)):
        if k in covered or secret_re.search(k):
            continue
        a, b = stg.get(k), prod.get(k)
        if json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True):
            continue
        if k in allowed:
            rows.append(("auth " + k, a, b, "PASS (allowed: %s)" % allowed[k]))
        else:
            rows.append(("auth " + k, a, b, "FAIL (differs, not allow-listed)"))
    return rows


def compare_headers(stg, prod, allow, label):
    """stg/prod: {lowercase header: value}."""
    allowed = allow.get("hosting", {})
    rows = []
    for h in HEADERS:
        a, b = stg.get(h), prod.get(h)
        if a == b:
            continue
        key = "%s %s" % (label, h)
        if key in allowed or h in allowed:
            rows.append((key, a, b, "PASS (allowed: %s)" % allowed.get(key, allowed.get(h))))
        else:
            rows.append((key, a, b, "FAIL (staging=%r production=%r)" % (a, b)))
    if not rows:
        rows.append(("hosting " + label, "same", "same", "PASS"))
    return rows


def http_headers(url):
    req = urllib.request.Request(url, headers={"User-Agent": "cascade-env-parity"})
    with urllib.request.urlopen(req, timeout=30) as r:
        hdr = {k.lower(): v for k, v in r.getheaders()}
        body = r.read().decode("utf-8", "replace") if "html" in hdr.get("content-type", "") else ""
    return hdr, body


def main_bundle(base, html):
    m = re.search(r'<script[^>]+src="([^"]+\.js[^"]*)"', html)
    return None if not m else (m.group(1) if m.group(1).startswith("http") else base + "/" + m.group(1).lstrip("/"))


def hosting_rows(allow):
    heads, htmls = {}, {}
    for env, base in HOSTS.items():
        heads[env], htmls[env] = http_headers(base + "/")
    rows = compare_headers(heads["staging"], heads["production"], allow, "/")
    js = {}
    for env, base in HOSTS.items():
        url = main_bundle(base, htmls[env])
        if url:
            js[env] = http_headers(url)[0]
    if len(js) == 2:
        rows += compare_headers(js["staging"], js["production"], allow, "main JS bundle")
    else:
        rows.append(("main JS bundle", "", "", "WARN (no external script tag found on /; bundle not compared)"))
    return rows


def db_query(api, token, ref, project, sql):
    return api(token, "POST", "/v1/projects/%s/database/query" % ref, {"query": sql}, project)


def fetch_db(api, token, ref, project):
    out = {}
    for cat, sql in SQL.items():
        rows = db_query(api, token, ref, project, sql)
        out[cat] = {("%s(%s)" % (r["name"], r["args"]) if "args" in r else r["name"]): r["def"] for r in rows}
    return out


def fetch_function_hashes(api, token, ref, project):
    """Edge function hash per slug from the Management API list (ezbr_sha256 when exposed, else version)."""
    fs = api(token, "GET", "/v1/projects/%s/functions" % ref, project=project)
    return {f["slug"]: str(f.get("ezbr_sha256") or f.get("version")) for f in fs}


def deep_rows(api, token, sref, pref, allow):
    """All deep checks. Returns (rows, detail_lines)."""
    s, p = fetch_db(api, token, sref, "staging"), fetch_db(api, token, pref, "production")
    rows, detail = [], []
    for cat in SQL:
        r, d = compare_defs(cat, s[cat], p[cat], allow)
        rows += r
        detail += d
    r, d = compare_defs("edge function hash", fetch_function_hashes(api, token, sref, "staging"),
                        fetch_function_hashes(api, token, pref, "production"), allow)
    return rows + r, detail + d
