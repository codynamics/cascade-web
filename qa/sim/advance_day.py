"""CAS-1911: advance ONE lee+ STAGING test account to day N of its first ten days, and leave the results in place.

    python -m qa.sim.advance_day --email lee+c30@codynamics.com.au --day 3 [--send]
    python -m qa.sim.advance_day --user <uuid> --day 3
    python -m qa.sim.advance_day --email lee+c30@codynamics.com.au --day 3 --timeline qa/human/<name>.json
    python -m qa.sim.advance_day --email lee+c30@codynamics.com.au --restore --original 2026-12-01T00:00:00+00:00

Sets auth.users.created_at to now - (N - 0.5) days (day 0 = now; the same rule as monitor/firstdays.py
created_at_for_day, whose function this reuses), then runs the monitor's find, push and email phases for that one
account (`python -m monitor --phase <p> --target-user <uuid>`). It does NOT clean up: alert batches, ledger rows and
the recorded push and email stay, so the tester sees them in the app and the lee+ inbox. Push is never delivered on
staging (CASCADE_ENV=staging); email is delivered only with --send (without it RESEND_API_KEY is withheld from the
monitor, so the email is rendered and recorded but not sent).

CAS-1912: --timeline first applies that day of the film timeline to public.qa_film_overlay (qa.sim.film_timeline). When
the overlay has any rows, the find phase runs on today's catalogue = movies.json with the overlay applied and yesterday's
= movies.json with each film's PREVIOUS overlay state applied, so a move between two days is a transition the engine
sees (upcoming -> in_cinema yields hits_cinema). movies.json itself is only read. Staging only (CASCADE_ENV=staging).

CAS-2017: before the day's phases, the account's EXISTING alert history moves back by the change in account age (old
created_at minus new created_at; --restore moves it forward by the same rule), so the Alerts screen's default Period
(Today) only holds the day's own alerts. Rows moved, for that one user only, non-null values only:
  * public.notifications: found_at, read_at, pushed_at, emailed_at, answered_at.
  * public.alert_batches: created_at, pushed_at, emailed_at, and sydney_date (a date; shifted by whole days, rounded).
Read by the Alerts screen, badge, catch-up/recap rules and the email "unseen" rule, and covered above: found_at (list
order, Period filter, badge window), read_at (unseen), emailed_at/pushed_at (unseen email rule, de-dupe), sydney_date
(one batch per day, recap/catch-up due dates). Not moved: public.email_lines_sent.sent_at (only its existence is read).

Refusals, in code, before any write or subprocess: a missing or production (ypccfyatejejslzlfrbf) SUPABASE_DB_URL /
SUPABASE_URL; an email that is not lee+<tag>@codynamics.com.au, or is lee+c1@codynamics.com.au; an account that
cannot be resolved (the monitor is never run unscoped).
"""
import argparse
import datetime as _dt
import json
import os
import re
import subprocess
import sys
import urllib.parse

from qa.sim import age_account, film_timeline

PHASES = ("find", "push", "email")
EMAIL_RE = re.compile(r"^lee\+[^@]+@codynamics\.com\.au$", re.I)
REFUSED_EMAILS = {"lee+c1@codynamics.com.au"}
_UUID = age_account._UUID


def created_at_for_day(day, now):
    """Same rule as monitor.firstdays.created_at_for_day (not imported: that module pulls in the whole journey harness)."""
    return now if day == 0 else now - _dt.timedelta(days=day - 0.5)


def check_email(email):
    e = (email or "").strip().lower()
    if not EMAIL_RE.match(e) or e in REFUSED_EMAILS:
        raise SystemExit("qa.sim.advance_day: REFUSING %r - only lee+<tag>@codynamics.com.au test accounts "
                         "(never lee+c1) may be advanced." % (email,))
    return e


def guard_env(env):
    """Both connection strings the run will use must be present and non-production, before anything else."""
    age_account.guard(env.get("SUPABASE_DB_URL", ""))
    url = env.get("SUPABASE_URL", "")
    if not url:
        raise SystemExit("qa.sim.advance_day: SUPABASE_URL is not set.")
    if age_account.PRODUCTION_REF in url:
        raise SystemExit("qa.sim.advance_day: REFUSING to run - SUPABASE_URL is PRODUCTION (%s)." % age_account.PRODUCTION_REF)


def psql_query(db_url):
    """Real read: one SQL statement through psql, returns stdout text."""
    def run(sql):
        r = subprocess.run(["psql", db_url, "-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
                           capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit("qa.sim.advance_day: psql failed:\n" + r.stderr[:500])
        return r.stdout
    return run


def resolve_user(run, email):
    """auth user uuid for `email`, or exit non-zero. `run(sql)` returns psql -At output."""
    out = (run("select id from auth.users where lower(email) = '%s'" % email.replace("'", "''")) or "").strip()
    ids = [l.strip() for l in out.splitlines() if l.strip()]
    if len(ids) != 1 or not _UUID.match(ids[0]):
        raise SystemExit("qa.sim.advance_day: cannot resolve exactly one account for %s - refusing to run the monitor "
                         "unscoped." % email)
    return ids[0]


def read_created_at(run, user_id):
    return (run("select created_at from auth.users where id = '%s'" % user_id) or "").strip()


NOTIF_COLS = ("found_at", "read_at", "pushed_at", "emailed_at", "answered_at")
BATCH_COLS = ("created_at", "pushed_at", "emailed_at")


def _parse_ts(s):
    t = _dt.datetime.fromisoformat(str(s).strip().replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=_dt.timezone.utc)


def _parse_ok(s):
    try:
        _parse_ts(s)
        return True
    except ValueError:
        return False


def shift_history_sql(user_id, shift):
    """SQL (one statement per table) moving one user's alert history back by `shift` (a timedelta; negative = forward)."""
    if not _UUID.match(str(user_id)):
        raise SystemExit("qa.sim.advance_day: cannot shift history for %r." % (user_id,))
    secs = shift.total_seconds()
    if secs == 0:
        return []
    iv = "interval '%s seconds'" % ("%d" % abs(secs) if secs == int(secs) else repr(abs(secs)))
    op = "-" if secs > 0 else "+"
    days = int(round(abs(secs) / 86400.0))
    nsets = ", ".join("%s = %s %s %s" % (c, c, op, iv) for c in NOTIF_COLS)       # NULL stays NULL
    bsets = ", ".join("%s = %s %s %s" % (c, c, op, iv) for c in BATCH_COLS)
    who = "where user_id = '%s'" % user_id
    out = ["update public.notifications set %s %s" % (nsets, who),
           "update public.alert_batches set %s %s" % (bsets, who)]
    if days:
        # unique (user_id, sydney_date) is checked row by row, so a 1-day shift can collide mid-statement:
        # park the dates far away first, then bring them to their final day.
        out.append("update public.alert_batches set sydney_date = sydney_date + 36500 %s" % who)
        out.append("update public.alert_batches set sydney_date = sydney_date - %d %s" % (36500 + days if op == "-" else 36500 - days, who))
    return out


def shift_history(run, user_id, old_created, new_created):
    """Move the account's existing alerts by the change in age. Returns the timedelta shifted."""
    shift = _parse_ts(old_created) - _parse_ts(new_created)
    for sql in shift_history_sql(user_id, shift):
        run(sql)
    return shift


def monitor_cmd(phase, user_id, catalogues=None):
    cmd = [sys.executable, "-m", "monitor", "--phase", phase, "--target-user", user_id]
    if catalogues and phase == "find":           # only the find phase diffs two catalogues
        cmd += ["--today", catalogues[0], "--yesterday", catalogues[1]]
    return cmd


def subprocess_monitor(cmd, env):
    r = subprocess.run(cmd, env=env, capture_output=True, text=True)
    sys.stdout.write(r.stdout[-4000:])
    if r.returncode != 0:
        raise SystemExit("qa.sim.advance_day: %s failed (exit %d):\n%s" % (" ".join(cmd[2:5]), r.returncode, r.stderr[-800:]))
    return r.stdout


def _store_reader(env):
    from monitor.store import store_from_env
    store = store_from_env()
    if store is None:
        return None
    return lambda uid: (store.fetch_user_notifications(uid), store.fetch_alert_batches(uid))


def result_block(email, user_id, day, created_at, before, after, outputs, send):
    """One printable block. `before`/`after` are (ledger rows, batches) of the account."""
    seen = {str(r.get("id")) for r in before[0]}
    new = [r for r in after[0] if str(r.get("id")) not in seen]
    by_moment = {}
    for r in new:
        by_moment.setdefault(r.get("moment") or "?", []).append(r.get("title") or str(r.get("movie_id")))
    old_b = {str(b.get("id")) for b in before[1]}
    new_b = [b for b in after[1] if str(b.get("id")) not in old_b]
    kinds = {}
    for b in new_b:
        kinds[b.get("kind") or "alert"] = kinds.get(b.get("kind") or "alert", 0) + 1
    lines = ["== advance_day ==", "account: %s (%s)" % (email, user_id), "day: %s" % day,
             "created_at written: %s" % created_at,
             "films found per moment: " + (json.dumps(by_moment, sort_keys=True) if by_moment else "none"),
             "in-app rows written: %d" % len(new)]
    pushed = [r for r in new if r.get("pushed_at")]
    mailed = [r for r in new if r.get("emailed_at")]
    lines.append("push recorded: %s" % (("%d row(s): " % len(pushed)) + "; ".join(str(r.get("title")) + " - " + str(r.get("detail") or "")
                                                                                    for r in pushed) if pushed else "none"))
    lines.append("email %s: %s" % ("sent" if send else "rendered (not delivered)",
                                   ("%d film(s): " % len(mailed)) + ", ".join(str(r.get("title")) for r in mailed) if mailed else "none"))
    lines.append("batches produced: " + (json.dumps(kinds, sort_keys=True) if kinds else "none")
                 + " (catch-up / recap / rating-reminder appear by kind)")
    return "\n".join(lines)


def advance(email=None, user=None, day=0, send=False, env=None, now=None, query=None, write=None, monitor=None,
            reader=None, out=print, timeline=None):
    """Guard, validate, resolve, age, run the three phases scoped to the account, report. Never cleans up."""
    env = dict(os.environ if env is None else env)
    guard_env(env)                               # 1. before any write or subprocess
    if email is not None:
        email = check_email(email)
    elif not (user and _UUID.match(str(user))):
        raise SystemExit("qa.sim.advance_day: give --email lee+...@codynamics.com.au or --user <uuid>.")
    if not 0 <= int(day) <= 60:
        raise SystemExit("qa.sim.advance_day: --day must be 0..60.")
    db_url = env["SUPABASE_DB_URL"]
    query = query or psql_query(db_url)
    user_id = user or resolve_user(query, email)
    if email is None:                            # --user: still only a lee+ test account
        found = (query("select email from auth.users where id = '%s'" % user_id) or "").strip()
        email = check_email(found)
    if not _UUID.match(user_id):
        raise SystemExit("qa.sim.advance_day: cannot resolve the account.")
    if timeline is not None:                     # CAS-1912: validate the file before anything is written
        timeline = timeline if isinstance(timeline, dict) else film_timeline.load_timeline(timeline)
    now = now or _dt.datetime.now(_dt.timezone.utc)
    created = created_at_for_day(int(day), now)
    before = reader(user_id) if reader else ([], [])
    old_created = read_created_at(query, user_id)
    if _parse_ok(old_created):                   # CAS-2017: earlier alerts move back with the account's age
        shift_history(write or age_account.psql_runner(db_url), user_id, old_created, created)
    written = age_account.set_created_at(db_url, user_id, created, run=write)
    child_env = dict(env, CASCADE_ENV="staging")
    catalogues = None
    if timeline is not None:
        for tid, what in film_timeline.apply_day(timeline, int(day), write or age_account.psql_runner(db_url), read=query):
            out("film_timeline: day %s film %s %s" % (day, tid, what))
    rows = film_timeline.roll_forward(film_timeline.read_rows(query), int(day))   # CAS-2022: no step today -> no replay
    if rows:
        catalogues = film_timeline.overlay_catalogues(rows)
    if not send:
        child_env.pop("RESEND_API_KEY", None)    # render and record only
    outputs = {}
    for phase in PHASES:
        outputs[phase] = (monitor or subprocess_monitor)(monitor_cmd(phase, user_id, catalogues), child_env)
    after = reader(user_id) if reader else ([], [])
    block = result_block(email, user_id, day, written, before, after, outputs, send)
    out(block)
    return block


def restore(email, original, env=None, query=None, write=None):
    env = dict(os.environ if env is None else env)
    guard_env(env)
    email = check_email(email)
    db_url = env["SUPABASE_DB_URL"]
    query = query or psql_query(db_url)
    user_id = resolve_user(query, email)
    old_created = read_created_at(query, user_id)
    if _parse_ok(old_created):                   # CAS-2017: the same rule in reverse (moves forward)
        shift_history(write or age_account.psql_runner(db_url), user_id, old_created, original)
    written = age_account.set_created_at(db_url, user_id, original, run=write)
    print("advance_day: %s created_at restored -> %s" % (email, written))
    return written


def main(argv=None, env=None, **kw):
    p = argparse.ArgumentParser(prog="python -m qa.sim.advance_day", description=__doc__.split("\n")[0])
    p.add_argument("--email")
    p.add_argument("--user")
    p.add_argument("--day", type=int)
    p.add_argument("--send", action="store_true", help="really deliver the email (push is never delivered on staging)")
    p.add_argument("--timeline", help="CAS-1912: qa/human/<name>.json - apply this day of the film timeline first")
    p.add_argument("--restore", action="store_true")
    p.add_argument("--original", help="ISO created_at to put back (with --restore)")
    a = p.parse_args(sys.argv[1:] if argv is None else argv)
    env = os.environ if env is None else env
    if a.restore:
        if not (a.email and a.original):
            raise SystemExit("qa.sim.advance_day: --restore needs --email and --original <iso>.")
        restore(a.email, a.original, env=env, query=kw.get("query"), write=kw.get("write"))
        return 0
    if a.day is None:
        raise SystemExit("qa.sim.advance_day: --day is required.")
    if "reader" not in kw:
        guard_env(env)
        kw["reader"] = _store_reader(env)
    advance(email=a.email, user=a.user, day=a.day, send=a.send, env=env, timeline=a.timeline, **kw)
    return 0


if __name__ == "__main__":
    sys.exit(main())
