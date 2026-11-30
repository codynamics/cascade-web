"""CAS-1771: render every email Cascade can send, with production settings, so a guard can look for a staging marker.

Used by ci/env_parity.py (the release gate) and monitor/tests/test_cas1771_no_staging_marker.py. Nothing is sent and
nothing touches the network: each monitor/ renderer is called with minimal in-memory rows, and the edge-function email
(supabase/functions/_shared/code_watch.ts) is read from its source constants (its real render is covered by
tests/js/cas1771-no-staging-marker.test.mjs, which runs under node).

Where an email's environment comes from:
  * auth emails (sign-in code fallback template, magic link, invite, recovery, email change, reauthentication):
    Supabase dashboard subjects/templates + SMTP sender name, per project (ci/env_parity.py reads them);
  * monitor/ emails (alerts, catch-up, recap, invites, replies, recommend, contact, daily report): no environment text
    is ever put into a subject, sender name or body; the sender is CASCADE_EMAIL_FROM / DEFAULT_FROM;
  * send-code-email edge function: fixed subject/body constants, sender from CASCADE_AUTH_FROM.
"""
import datetime as dt
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CODE_WATCH_TS = os.path.join(ROOT, "supabase", "functions", "_shared", "code_watch.ts")
MARKER_RE = re.compile(r"staging", re.I)


def _ensure_path():
    if ROOT not in sys.path:
        sys.path.insert(0, ROOT)


def edge_code_email():
    """(subject, html template) of the send-code-email edge function, read from the source constants."""
    src = open(CODE_WATCH_TS, encoding="utf-8").read()
    subj = re.search(r'CODE_EMAIL_SUBJECT\s*=\s*"([^"]*)"', src)
    body = re.search(r"const CODE_EMAIL_HTML\s*=(.*?);\n\n", src, re.S)
    if not subj or not body:
        raise RuntimeError("could not find CODE_EMAIL_SUBJECT / CODE_EMAIL_HTML in code_watch.ts")
    return subj.group(1), body.group(1)


def render_all():
    """{path name: [subject, sender, body...]} for every non-auth email, rendered with production config."""
    _ensure_path()
    from monitor import render_digest
    from monitor import emailer, invitemail, invitereply, recommend, contact, metrics_report
    from monitor.matching import Hit, _rank_key
    from monitor.store import InMemoryStore
    from monitor.transitions import Transition

    saved = os.environ.pop(emailer.CASCADE_ENV_ENV, None)   # production: CASCADE_ENV unset / not "staging"
    try:
        today = dt.date(2026, 10, 5)

        def hit(moment):
            t = Transition(movie_id="1", title="Test Film", moment=moment, services=[], price=None, movie={})
            return Hit(user_id="u", cascade_id="id-a", cascade_name="Some Agent", transition=t,
                       rank=_rank_key({"criteria": {"order": None}}))

        out = {}
        sender = os.environ.get(emailer.FROM_ENV) or emailer.DEFAULT_FROM
        d = render_digest([hit("hits_cinema")], site_url="https://x.test/", today=today)
        out["monitor: daily alert digest"] = [d["subject"], sender, d["html"], d["text"]]
        d = render_digest([hit("catchup")], site_url="https://x.test/", today=today, kind="catchup")
        out["monitor: catch-up email"] = [d["subject"], sender, d["html"], d["text"]]
        inv = {"id": 1, "token": "abc1234567", "to_email": "a@example.test", "to_name": "Priya",
               "created_at": "2026-09-08T09:00:00+00:00", "sender_name": "lee", "film_title": "Test Film",
               "tmdb_id": 1, "suggested_date": None, "note": None}
        e = invitemail.render_email(inv)
        out["monitor: invite email"] = [e["subject"], sender, e["html"], e["text"]]
        rep = {"id": 1, "token": "abc1234567", "sender_id": "u", "to_name": "Sam", "film_title": "Test Film",
               "tmdb_id": 1, "answer": "yes", "created_at": "2026-09-12T09:00:00+00:00", "notified_at": None}
        e = invitereply.render_email([rep])
        out["monitor: invite reply email"] = [e["subject"], sender, e["html"], e["text"]]
        rec = {"id": 1, "sender_id": "u", "sender_name": "lee", "to_name": "Priya", "to_email": "a@example.test",
               "message": "Hi Priya", "created_at": "2026-09-08T09:00:00+00:00", "sent_at": None}
        e = recommend.render_email(rec)
        out["monitor: recommend email"] = [e["subject"], sender, e["html"], e["text"]]
        row = {"id": 1, "user_id": None, "client_key": "d1", "category": "bug", "email": "g@example.test",
               "message": "It broke.", "diagnostics": None, "build": "v1.0.0 · build 1 · abc1234",
               "created_at": "2026-07-16T09:12:00+00:00", "sent_at": None, "attachment_path": None}
        e = contact.render_digest([row], InMemoryStore())
        out["monitor: contact digest"] = [e["subject"], sender, e["html"], e["text"]]
        now = dt.datetime(2026, 10, 5, tzinfo=dt.timezone.utc)
        data = {"health": metrics_report.build_health(now, None, None, None),
                "members": metrics_report.build_members(now, None),
                "onboarding": metrics_report.build_onboarding(now, None, None)}
        e = metrics_report.render_report(data, today)
        out["monitor: daily report"] = [e["subject"], sender, e["html"]]
    finally:
        if saved is not None:
            os.environ[emailer.CASCADE_ENV_ENV] = saved
    subj, body = edge_code_email()
    out["edge: send-code-email"] = [subj, "from CASCADE_AUTH_FROM", body]
    return out


def staging_hits(parts):
    return [p for p in parts if MARKER_RE.search(str(p or ""))]
