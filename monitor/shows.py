"""CAS-2343 — TV show alerts. The monitor reads the show catalogue (`shows.json` pointer -> hashed file) and the
member's `show_progress`, and produces `Hit`s for the show moments below. Everything here sits behind the
`app_config` flag `shows_enabled`: the caller does not call this with the flag off, and with no show catalogue
published there is nothing to read, so a flag-off run produces no show moments at all.

Moments (each at most once per member, per show, per season — see `already` / the ledger keys). Never per episode:

    show_announced            a new show gets a first-air date                      (genre's Shows alert on)
    show_premiere_week        a show / new season premieres in the next 7 days     (followed, or Shows-alert genre)
    show_new_season_on_service a new season becomes available on one of the member's services
    show_renewed              a followed show gets a new season dated
    show_on_service           a followed show arrives on one of the member's services
    show_leaving              a followed, unfinished show is leaving a member's service (only where the data
                              carries a leave date on the offer; otherwise skipped)
    show_ended                a followed, unfinished show is marked Ended or Cancelled

"Followed" = the member has set a Progress on the show (Watching / Up to date / Finished — not Dropped) or has its
Alert on (a `film_watch` row for the `tv:` id). Admission: a show alerts for a Shows-alert genre only if it would
appear in at least one of the member's own Shows lists (the engine's own answer, via shows_shim.mjs: no surface
shows what the listing would not); a followed show is already on the member's surface by their own act.

The ledger rows carry cascade_id NULL (a show alert has no owning agent, exactly like a per-film Watch-it alert),
and the season rides in `detail.season`, so the once-per-season key is (user_id, show id, moment, season).

Moments that need to know what CHANGED (announced, new season, renewed, on service, ended) compare today's show
catalogue with yesterday's. With no yesterday there is no news to report, so those stay silent rather than
announcing the whole catalogue; premiere-week and leaving are date-driven and need no baseline.
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import subprocess
from pathlib import Path

from .matching import Hit
from .transitions import Transition

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOWS_POINTER = os.path.join(_REPO_ROOT, "shows.json")
_SHIM_PATH = Path(__file__).resolve().parent / "shows_shim.mjs"

SHOW_MOMENTS = ("show_announced", "show_premiere_week", "show_new_season_on_service", "show_renewed",
                "show_on_service", "show_leaving", "show_ended")
PREMIERE_DAYS = 7
LEAVING_DAYS = 7
ENDED_STATUSES = ("Ended", "Canceled", "Cancelled")
# A Progress of any of these means the member is following the show; Dropped means they are not.
FOLLOWING_STATES = ("watching", "up_to_date", "finished")
DONE_STATES = ("finished", "dropped")


def flag_on(store) -> bool:
    """CAS-2352: the server-side `app_config.shows_enabled` flag, read from the store; a store without it (or one
    that cannot be read) is flag off, the same honest default show_hits_for_run uses."""
    fn = getattr(store, "fetch_shows_enabled", None)
    if not callable(fn):
        return False
    try:
        return bool(fn())
    except Exception:  # noqa: BLE001
        return False


def is_show_id(movie_id) -> bool:
    return isinstance(movie_id, str) and movie_id.startswith("tv:")


# --------------------------------------------------------------------------- #
# catalogue loading
# --------------------------------------------------------------------------- #
def _records(doc) -> list:
    if isinstance(doc, dict):
        doc = doc.get("shows") or doc.get("movies") or []
    return [r for r in (doc or []) if isinstance(r, dict) and is_show_id(r.get("id"))]


def load_shows(pointer_path: str = SHOWS_POINTER) -> list:
    """Today's shows: the pointer file names the hashed catalogue file. [] when none is published."""
    try:
        with open(pointer_path, encoding="utf-8") as fh:
            pointer = json.load(fh)
        with open(os.path.join(os.path.dirname(pointer_path), pointer["file"]), encoding="utf-8") as fh:
            return _records(json.load(fh))
    except (OSError, ValueError, KeyError, TypeError):
        return []


def _git(*args):
    return subprocess.run(["git", *args], cwd=_REPO_ROOT, capture_output=True, text=True)


def load_prev_shows() -> list:
    """Yesterday's shows from git history (the last refresh of the pointer on an earlier calendar day), or [] when
    there is none — which makes the change-driven moments silent, never a spray."""
    try:
        from .catalogue import _prior_day_ref
        ref = _prior_day_ref("shows.json")
        if not ref:
            return []
        ptr = _git("show", f"{ref}:shows.json")
        if ptr.returncode != 0 or not ptr.stdout.strip():
            return []
        body = _git("show", f"{ref}:{json.loads(ptr.stdout)['file']}")
        if body.returncode != 0 or not body.stdout.strip():
            return []
        return _records(json.loads(body.stdout))
    except (OSError, ValueError, KeyError, TypeError):
        return []


# --------------------------------------------------------------------------- #
# admission: the member's own Shows lists, answered by the shipped engine
# --------------------------------------------------------------------------- #
def moods_of(user_prefs_row) -> list:
    view = (user_prefs_row or {}).get("view")
    moods = view.get("moods") if isinstance(view, dict) else None
    return [m for m in (moods or ()) if isinstance(m, dict) and m.get("medium") in ("shows", "both")]


def compute_show_admission(shows: list, user_prefs_rows: dict, progress_by_user: dict) -> dict:
    """{user_id: {show id, ...}} listed by at least one of that member's own Shows lists. One engine call per run."""
    users = [{"userId": str(uid), "moods": moods_of(row), "progress": progress_by_user.get(str(uid)) or {}}
             for uid, row in (user_prefs_rows or {}).items() if moods_of(row)]
    if not users or not shows:
        return {}
    proc = subprocess.run(["node", str(_SHIM_PATH)], input=json.dumps({"shows": shows, "users": users}),
                          capture_output=True, text=True, encoding="utf-8", timeout=120)
    if proc.returncode != 0:
        raise RuntimeError(f"shows_shim.mjs failed (exit {proc.returncode}): {proc.stderr.strip()}")
    try:
        result = json.loads(proc.stdout)
    except json.JSONDecodeError as err:
        raise RuntimeError(f"shows_shim.mjs produced invalid JSON: {err}\n{proc.stdout[:500]}") from err
    return {uid: set(ids) for uid, ids in result.items()}


# --------------------------------------------------------------------------- #
# the moments
# --------------------------------------------------------------------------- #
def _date(value):
    try:
        return _dt.date.fromisoformat(str(value)[:10]) if value else None
    except (ValueError, TypeError):
        return None


def _dated_seasons(show: dict) -> dict:
    return {int(s["n"]): _date(s.get("air_date")) for s in (show.get("seasons") or [])
            if isinstance(s, dict) and s.get("n") is not None and _date(s.get("air_date"))}


def _latest_aired(show: dict, today) -> int:
    aired = [n for n, d in _dated_seasons(show).items() if d <= today]
    return max(aired) if aired else 0


def _stream_services(show: dict) -> set:
    return {str(o.get("service")).strip().lower() for o in (show.get("offers") or [])
            if o.get("type") in ("sub", "free") and o.get("service")}


def _service_names(show: dict, keys: set) -> list:
    out = []
    for o in show.get("offers") or []:
        if o.get("type") in ("sub", "free") and str(o.get("service") or "").strip().lower() in keys \
                and o["service"] not in out:
            out.append(o["service"])
    return out


def _leaving(show: dict, today) -> dict:
    """{service key: leave date} for streaming offers that carry a leave date inside the next LEAVING_DAYS."""
    out = {}
    for o in show.get("offers") or []:
        d = _date(o.get("leaves") or o.get("leaving_date") or o.get("expires"))
        if o.get("type") in ("sub", "free") and d and today <= d <= today + _dt.timedelta(days=LEAVING_DAYS):
            out[str(o.get("service")).strip().lower()] = d
    return out


def show_events(show: dict, prev: dict, today, baseline: bool) -> list:
    """The user-independent facts for one show today: [(moment, season, data)]. `prev` is yesterday's record (or
    None); `baseline` says whether a yesterday catalogue exists at all."""
    ev = []
    seasons = _dated_seasons(show)
    horizon = today + _dt.timedelta(days=PREMIERE_DAYS)
    for n, d in sorted(seasons.items()):
        if today <= d <= horizon:
            ev.append(("show_premiere_week", n, {}))
    latest = _latest_aired(show, today)
    if baseline:
        first = _date(show.get("first_air_date"))
        if first and first >= today and (prev is None or not _date(prev.get("first_air_date"))):
            ev.append(("show_announced", 1, {}))
        if prev is not None:
            if latest > _latest_aired(prev, today):
                ev.append(("show_new_season_on_service", latest, {}))
            for n, d in sorted(seasons.items()):
                if n >= 2 and d >= today and n not in _dated_seasons(prev):
                    ev.append(("show_renewed", n, {}))
            gained = _stream_services(show) - _stream_services(prev)
            if gained:
                ev.append(("show_on_service", latest, {"services": gained}))
            if (show.get("status_tmdb") in ENDED_STATUSES and prev.get("status_tmdb") not in ENDED_STATUSES):
                ev.append(("show_ended", int(show.get("number_of_seasons") or latest or 0), {}))
    for svc, _d in _leaving(show, today).items():
        ev.append(("show_leaving", latest, {"services": {svc}}))
    return ev


def match_shows(shows: list, prev_shows: list, run_date, *, user_prefs_rows: dict, cascades: list,
                progress_rows: list, watches: list, admission: dict, already=None, excluded=None) -> dict:
    """{user_id: [Hit]} for the show moments (see the module docstring). Pure: no I/O.

    already : {(user_id, show id, moment, season)} ledger keys — an alert already told is never told again.
    excluded: {user_id: {moment, ...}} — the member's globally muted alert types.
    """
    already = set(already or ())
    excluded = excluded or {}
    baseline = bool(prev_shows)
    prev_by_id = {s["id"]: s for s in prev_shows}

    progress: dict = {}
    for r in progress_rows or ():
        progress.setdefault(str(r.get("user_id")), {})[r.get("show_id")] = r.get("state")
    alert_on: dict = {}
    for w in watches or ():
        if is_show_id(str(w.get("movie_id"))) and (w.get("windows") or []):
            alert_on.setdefault(str(w.get("user_id")), set()).add(str(w.get("movie_id")))
    genre_on: dict = {}
    for c in cascades or ():
        styles = ((c.get("criteria") or {}).get("styles")) or {}
        for g, st in styles.items():
            if isinstance(st, dict) and st.get("showAl"):
                genre_on.setdefault(str(c.get("user_id")), set()).add(g)

    members = set(progress) | set(alert_on) | set(genre_on)
    events = [(s, show_events(s, prev_by_id.get(s["id"]), run_date, baseline)) for s in shows]
    events = [(s, ev) for s, ev in events if ev]
    out: dict = {}
    for uid in sorted(members):
        subs = {str(x).strip().lower() for x in ((user_prefs_rows.get(uid) or {}).get("sub_services") or [])}
        mine = progress.get(uid, {})
        listed = (admission or {}).get(uid) or set()
        muted = excluded.get(uid) or set()
        told = set()
        for s, evs in events:
            sid = s["id"]
            state = mine.get(sid)
            followed = (state in FOLLOWING_STATES) or sid in alert_on.get(uid, set())
            unfinished = followed and state not in DONE_STATES
            by_genre = bool(set(s.get("genres") or []) & genre_on.get(uid, set())) and sid in listed
            for moment, season, data in evs:
                if moment in muted or (uid, sid, moment, season) in already or (uid, sid, moment, season) in told:
                    continue
                svcs = sorted(_service_names(s, (data.get("services") or subs) & subs)) if moment != "show_premiere_week" \
                    else []
                if moment == "show_announced":
                    ok = by_genre
                elif moment == "show_premiere_week":
                    ok = followed or by_genre
                elif moment == "show_new_season_on_service":
                    ok = (followed or by_genre) and bool(_stream_services(s) & subs)
                    svcs = _service_names(s, _stream_services(s) & subs)
                elif moment == "show_renewed":
                    ok = followed
                elif moment == "show_on_service":
                    ok = followed and bool(data["services"] & subs) \
                        and (uid, sid, "show_new_season_on_service", season) not in told
                elif moment == "show_leaving":
                    ok = unfinished and bool(data["services"] & subs)
                else:   # show_ended
                    ok = unfinished
                if not ok:
                    continue
                told.add((uid, sid, moment, season))
                t = Transition(movie_id=sid, title=s.get("title") or "", moment=moment, services=svcs,
                               movie=s, season=season)
                out.setdefault(uid, []).append(Hit(user_id=uid, cascade_id=None, cascade_name="Shows", transition=t))
    return out
