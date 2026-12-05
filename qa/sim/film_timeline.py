"""CAS-1912: STAGING film-timeline overlay - chosen films really move Upcoming -> ... -> streaming for a human test.

    python -m qa.sim.film_timeline --file qa/human/<name>.json --day N
    python -m qa.sim.film_timeline --clear

A timeline file reuses the journey `steps` shape, with a day number where the journey has a date:

    {"name": "...", "films": [{"tmdb_id": 123, "label": "...",
        "steps": [{"name": "...", "day": 3, "status": [...], "release_date": "YYYY-MM-DD"|null, "offers": [...]}]}]}

`--day N` writes, for every film in the file, the state of its latest step with day <= N into public.qa_film_overlay
(a film with no step yet is left alone). Each row keeps `prev`, the state it had before this move (plus `day`, the simulated day the row was written for), so yesterday's
catalogue can be rebuilt exactly; a re-run of the SAME day never erases the transition, but a later day (CAS-2022) rolls prev forward to the current
state so nothing replays. `--clear` deletes every row. The real catalogue files (movies.json, catalogue.json) are never written:
the overlay is applied on top of them, in memory, by the staging app and by `overlay_catalogues` below.

Staging only: SUPABASE_DB_URL / SUPABASE_URL are checked FIRST and the command exits non-zero before any write if
either names production (ypccfyatejejslzlfrbf) or the DB URL is missing.
"""
import argparse
import copy
import json
import os
import sys
import tempfile

from qa.sim import age_account

TABLE = "public.qa_film_overlay"
FIELDS = ("status", "cinema_date", "release_date", "offers")
_REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MOVIES_JSON = os.path.join(_REPO, "movies.json")


def guard_env(env):
    """Both connection strings must be non-production (and the DB URL present), before anything else happens."""
    age_account.guard(env.get("SUPABASE_DB_URL", ""))
    if age_account.PRODUCTION_REF in env.get("SUPABASE_URL", ""):
        raise SystemExit("qa.sim.film_timeline: REFUSING to run - SUPABASE_URL is PRODUCTION (%s)." % age_account.PRODUCTION_REF)


def load_timeline(path):
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    films = doc.get("films")
    if not isinstance(films, list) or not films:
        raise SystemExit("qa.sim.film_timeline: %s has no films." % path)
    for f in films:
        if not isinstance(f.get("tmdb_id"), int) or isinstance(f.get("tmdb_id"), bool) or f["tmdb_id"] <= 0:
            raise SystemExit("qa.sim.film_timeline: every film needs a positive integer tmdb_id (got %r)." % (f.get("tmdb_id"),))
        for s in f.get("steps") or []:
            if not isinstance(s.get("day"), int) or not isinstance(s.get("status"), list) or not s["status"]:
                raise SystemExit("qa.sim.film_timeline: film %s step %r needs an integer day and a status list."
                                 % (f["tmdb_id"], s.get("name")))
    return doc


def state_for_day(film, day):
    """The film's state on `day`: its latest step with step.day <= day, or None before its first step."""
    steps = [s for s in film.get("steps") or [] if s["day"] <= day]
    if not steps:
        return None
    s = max(steps, key=lambda x: x["day"])
    rel = s.get("release_date")
    return {"status": list(s["status"]), "cinema_date": s.get("cinema_date", rel), "release_date": rel,
            "offers": copy.deepcopy(s.get("offers") or [])}


def _sql_lit(v):
    return "'" + str(v).replace("'", "''") + "'"


def _json_lit(v):
    return "$j$" + json.dumps(v, sort_keys=True) + "$j$::jsonb"


def _date_lit(v):
    return "null" if v is None else _sql_lit(v) + "::date"


def _status_lit(v):
    return "array[" + ",".join(_sql_lit(s) for s in v) + "]::text[]"


def read_rows(run):
    """Every overlay row as a list of dicts. `run(sql)` returns psql -At output."""
    out = (run("select coalesce(json_agg(t order by t.tmdb_id), '[]'::json) from "
               "(select tmdb_id, status, cinema_date, release_date, offers, label, prev from %s) t" % TABLE) or "").strip()
    try:
        rows = json.loads(out or "[]")
    except ValueError:
        return []
    return rows if isinstance(rows, list) else []


def _state_of(row):
    return {k: row.get(k) for k in FIELDS}


def _row_day(row):
    """CAS-2022: the simulated day this row's current state was written for (kept in `prev`.day), or None for a row
    written before this change (treated as 'unknown': its prev is left alone)."""
    prev = row.get("prev")
    d = prev.get("day") if isinstance(prev, dict) else None
    return d if isinstance(d, int) and not isinstance(d, bool) else None


def _prev_state(row):
    """The state `prev` holds (the film before its last move), or None when it was not in the overlay / catalogue-only."""
    prev = row.get("prev")
    if isinstance(prev, dict) and "status" in prev:
        return {k: prev.get(k) for k in FIELDS}
    return None


def roll_forward(rows, day):
    """CAS-2022: rows last written for an EARLIER day than `day` carry no move into `day`: their prev becomes their
    current state, so yesterday == today and the engine does not replay. Returns new dicts; the input is untouched."""
    out = []
    for r in rows:
        d = _row_day(r)
        if d is not None and d < day:
            r = dict(r, prev=dict(_state_of(r), day=day))
        out.append(r)
    return out


def _write_row(run, tid, state, label, prev):
    run("insert into %s (tmdb_id, status, cinema_date, release_date, offers, label, prev, updated_at) values "
        "(%d, %s, %s, %s, %s, %s, %s, now()) on conflict (tmdb_id) do update set status = excluded.status, "
        "cinema_date = excluded.cinema_date, release_date = excluded.release_date, offers = excluded.offers, "
        "label = excluded.label, prev = excluded.prev, updated_at = now()"
        % (TABLE, tid, _status_lit(state["status"]), _date_lit(state["cinema_date"]), _date_lit(state["release_date"]),
           _json_lit(state["offers"]), _sql_lit(label), _json_lit(prev)))


def apply_day(timeline, day, run, read=None):
    """Write day `day`'s state for every film in `timeline`. Returns [(tmdb_id, 'moved'|'same'|'skipped')].
    `run(sql)` writes, `read(sql)` returns psql -At output (defaults to `run`)."""
    existing = {int(r["tmdb_id"]): r for r in read_rows(read or run)}
    report = []
    for film in timeline["films"]:
        tid = film["tmdb_id"]
        state = state_for_day(film, day)
        if state is None:
            report.append((tid, "skipped"))
            continue
        row = existing.get(tid)
        if row is not None and _state_of(row) == state:
            d = _row_day(row)
            if d is not None and d < day:       # CAS-2022: written for an earlier day -> yesterday == today, nothing replays
                _write_row(run, tid, state, film.get("label") or "", dict(state, day=day))
            report.append((tid, "same"))             # same day re-run: keep `prev` so the move stays visible
            continue
        prev = dict(_state_of(row), day=day) if row is not None else {"day": day}
        _write_row(run, tid, state, film.get("label") or "", prev)
        report.append((tid, "moved"))
    return report


def clear(run):
    run("delete from %s" % TABLE)


# ---- the overlay applied to the real catalogue (in memory; movies.json is only ever read) ----------------------
def _apply(movie, state):
    m = copy.deepcopy(movie)
    m["status"] = list(state["status"] or [])
    m["cinema_date"] = state.get("cinema_date")
    m["release_date"] = state.get("release_date")
    m["offers"] = copy.deepcopy(state.get("offers") or [])
    day = state.get("release_date") or state.get("cinema_date")
    m["window_dates"] = {s: day for s in m["status"]}      # same rule as monitor.journey.film_variant
    return m


def overlay_movies(movies, rows, which):
    """`movies` with the overlay applied: which='today' -> each row's current state, 'yesterday' -> its `prev`
    (a row with no prev was not there yesterday, so its film stays as the real catalogue has it)."""
    by_id = {int(r["tmdb_id"]): r for r in rows}
    out = []
    for m in movies:
        row = by_id.get(m.get("tmdb_id")) if isinstance(m.get("tmdb_id"), int) else None
        if row is None:
            out.append(m)
        elif which == "today":
            out.append(_apply(m, _state_of(row)))
        elif _prev_state(row):
            out.append(_apply(m, _prev_state(row)))
        else:
            out.append(m)
    return out


def overlay_catalogues(rows, movies_path=MOVIES_JSON, tmpdir=None):
    """Write today's and yesterday's catalogues (real + overlay) to temp files; return (today_path, yesterday_path).
    movies.json is opened for reading only."""
    from monitor.catalogue import load_catalogue_file
    real = load_catalogue_file(movies_path)
    d = tmpdir or tempfile.mkdtemp(prefix="cas1912-")
    paths = []
    for which in ("today", "yesterday"):
        p = os.path.join(d, which + ".json")
        with open(p, "w", encoding="utf-8") as fh:
            json.dump({"movies": overlay_movies(real, rows, which)}, fh)
        paths.append(p)
    return tuple(paths)


def main(argv=None, env=None, run=None):
    env = os.environ if env is None else env
    p = argparse.ArgumentParser(prog="python -m qa.sim.film_timeline", description=__doc__.split("\n")[0])
    p.add_argument("--file", help="qa/human/<name>.json")
    p.add_argument("--day", type=int)
    p.add_argument("--clear", action="store_true", help="delete every overlay row")
    a = p.parse_args(sys.argv[1:] if argv is None else argv)
    guard_env(env)                                   # before anything is read or written
    if a.clear:
        clear(run or age_account.psql_runner(env["SUPABASE_DB_URL"]))
        print("film_timeline: overlay cleared.")
        return 0
    if not a.file or a.day is None:
        raise SystemExit("qa.sim.film_timeline: give --file <timeline.json> --day N, or --clear.")
    timeline = load_timeline(a.file)
    for tid, what in apply_day(timeline, a.day, run or age_account.psql_runner(env["SUPABASE_DB_URL"])):
        print("film_timeline: day %d film %d %s" % (a.day, tid, what))
    return 0


if __name__ == "__main__":
    sys.exit(main())
