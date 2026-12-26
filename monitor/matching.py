"""Match transitions to users' Cascades, then de-dupe (CAS-85 / spec 26771457 §5).

A transition (from ``transitions.py``) fires an alert for a Cascade when ALL hold:

  1. the transition's ``moment`` is one the Cascade asked for (``alert_moments``);
  2. the transition's movie is one the Cascade ADMITS — CAS-825: this is now a lookup into the
     SHIPPED engine's own answer (compute_admission(), via admit_shim.mjs), not a second, hand-
     ported field-by-field matcher;
  3. for a streaming moment, the service is one the Cascade cares about (when it names any);
  4. it hasn't been sent before — ``(cascade_id, movie_id, moment)`` not already in the
     ``notifications`` ledger.

Admission is asked of app_template.html's real ``matchesCriteria`` (loaded, unmodified, out of the
BUILT index.html — see tests/js/engine.mjs's CAS-231 harness) so an email only ever fires for a
film the user's Cascade would also surface in the app; the two can no longer drift apart the way
the old hand-port did (CAS-825 observation: 89% of Moving-screen films belonged to no agent).

Pure and side-effect free; the caller owns Supabase I/O (see store.py) and the one
``admit_shim.mjs`` subprocess call (see compute_admission() below).
"""
from __future__ import annotations

import datetime as _dt
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

# tier_rank is the same monotonic-progress test transitions.py already imports; reused here (CAS-602)
# to find a film's own current window (its highest-ranked status member) rather than to guard a moment.
from poc_pipeline import tier_rank

from .transitions import Transition, _STATUS_MOMENTS, _detail_for

# CAS-825: admit_shim.mjs, invoked once per monitor run by compute_admission() below.
_SHIM_PATH = Path(__file__).resolve().parent / "admit_shim.mjs"
# CAS-1097: placement_shim.mjs, invoked once per monitor run by compute_auto_placements() below.
_PLACEMENT_SHIM_PATH = Path(__file__).resolve().parent / "placement_shim.mjs"
# CAS-1196: score_shim.mjs, invoked once per monitor run by compute_scores() below.
_SCORE_SHIM_PATH = Path(__file__).resolve().parent / "score_shim.mjs"


@dataclass
class Hit:
    """One Cascade catching one transition, for one user."""
    user_id: str
    cascade_id: str
    cascade_name: str
    transition: object      # monitor.transitions.Transition
    # CAS-244: which channels THIS agent will accept, read from criteria.channelsLive. None means the agent
    # predates the setting and takes whatever the account allows — the behaviour it already had.
    channels: Optional[dict] = None
    # CAS-849: this cascade's own _rank_key() tuple. CAS-1196 retired the digest's old rank-ordered
    # agent sections (the email now orders by Cascade score instead — see emailer._ordered_by_score),
    # so this is unread there now; kept for any other caller that still wants a hit's owning agent's
    # rank without re-deriving it from a cascade row it doesn't have. None for a hit with no cascade
    # (a per-film Watch it tick).
    rank: Optional[tuple] = None

    def wants(self, channel: str) -> bool:
        """Does this agent accept delivery on `channel` ("in_app" | "email" | "push")?

        The account still decides what is AVAILABLE — this only ever narrows it, and the caller applies the
        account's own answer first. An agent that has never been asked accepts everything the account allows.

        CAS-465: "push" is not a fourth independent switch — from the user's mental model, allowing
        in-app notifications IS allowing Cascade to notify them, so push rides the same per-agent
        answer as "in_app" rather than needing its own `channelsLive` key.
        """
        if channel == "push":
            channel = "in_app"
        if not self.channels:
            return True
        return bool(self.channels.get(channel, True))

    def notification_row(self) -> dict:
        # CAS-185: the ledger is the in-app delivery as well as the email de-dupe, so it carries
        # what the bell needs to draw a row — the agent that caught the film and the film's title.
        # Deriving those in the app would mean the bell going blank for a film that has since left
        # the catalogue, and "we told you about this" is a fact about the past, not about today.
        return {
            "user_id": self.user_id,
            "cascade_id": self.cascade_id,
            "movie_id": self.transition.movie_id,
            "moment": self.transition.moment,
            "cascade_name": self.cascade_name,
            "title": self.transition.title,
            # CAS-1504: what the 17:00 email needs to draw the same card without re-running the diff.
            "detail": {"services": list(self.transition.services), "price": self.transition.price,
                       **({"stage": self.transition.stage} if self.transition.stage else {}),
                       **({"season": self.transition.season} if getattr(self.transition, "season", None) is not None else {})},
        }


# --------------------------------------------------------------------------- #
# window placement (CAS-841) — window key (film_watch.windows, whether persisted there by the
# app's own auto-placement (CAS-726) or a manual Watch-it tick, CAS-484) -> the moment that
# window's arrival fires. Shared by match() below and match_film_watches() further down, which
# predates this mapping living up here.
# --------------------------------------------------------------------------- #
WINDOW_TO_MOMENT = {
    "in_cinema": "hits_cinema",
    "premium": "hits_pvod",
    "rent": "hits_rent",
    "stream": "hits_stream",
}
MOMENT_TO_WINDOW = {moment: window for window, moment in WINDOW_TO_MOMENT.items()}
WINDOW_ARRIVAL_MOMENTS = frozenset(WINDOW_TO_MOMENT.values())

# CAS-1237: opens_soon/past_opening_weekend are cinema-opening REMINDERS — they must stand down
# once the user's own Watch On for the film has moved past cinema (Rent/Stream, hand-set or auto),
# since a reminder to see it in cinemas is false for a film the user has already placed elsewhere.
REMINDER_MOMENTS = frozenset({"opens_soon", "past_opening_weekend"})

# CAS-918: the rung ladder a film's Watch On climbs, lowest first — used to tell a genuine
# forward move (Rent -> Stream overnight) from a moment for a window the film hasn't reached yet.
WINDOW_RANK = {"in_cinema": 1, "premium": 2, "rent": 3, "stream": 4}


def _film_watch_placements(film_watches) -> dict:
    """{(user_id, movie_id): {"windows": {window_key, ...}, "sources": {window_key: "auto"|
    "manual"}}} from film_watch rows, both id parts of the key stringified so lookups match
    however `transitions`/`cascades` already key their own ids. A row with an empty (or absent)
    `windows` contributes nothing — CAS-841 treats that the same as no row at all. `sources`
    (CAS-918) rides alongside, defaulting to {} for a row that predates it or never set it."""
    out: dict = {}
    for w in film_watches or ():
        windows = set(w.get("windows") or ())
        if not windows:
            continue
        row = out.setdefault((str(w.get("user_id")), str(w.get("movie_id"))),
                              {"windows": set(), "sources": {}})
        row["windows"].update(windows)
        row["sources"].update(w.get("sources") or {})
    return out


def _current_watch_on(placements: dict, user_id, movie_id) -> Optional[str]:
    """CAS-1237: the film's current Watch On for this user — the highest-ranked member of its
    placement set (WINDOW_RANK; Watch On is single-select on the client, so in steady state there
    is at most one member, with CAS-918's overnight rollover the only case where two briefly
    coexist, in which case the FURTHER one is what the user would actually see on the card). None
    when the film carries no placement row at all (or an empty one) — "no Watch On set"."""
    row = placements.get((str(user_id), str(movie_id)))
    windows = row["windows"] if row else None
    if not windows:
        return None
    return max(windows, key=lambda w: WINDOW_RANK.get(w, 0))


def _forward_matches(windows_here: set, sources: dict, target: str) -> bool:
    """CAS-918: a window-arrival moment for `target` also matches when the film's placement
    hasn't reached `target` yet but every window it HAS reached is an auto placement strictly
    earlier than `target` on WINDOW_RANK — the overnight-rollover case where a film moved
    Rent -> Stream because it reached Stream unwatched, but the app's own placement pass (which
    writes `film_watch`) hasn't caught up yet. A manual placement never forward-matches, and
    neither does a window at or after `target` (that is either the direct-match case above, or a
    moment for a window the film hasn't reached — CAS-841's existing fail-closed behaviour)."""
    target_rank = WINDOW_RANK[target]
    for w in windows_here:
        if sources.get(w) != "auto":
            return False
        if WINDOW_RANK.get(w, target_rank) >= target_rank:
            return False
    return True


def _own_watch_on_ok(placements: dict, user_id, movie_id, moment: Optional[str]) -> bool:
    """CAS-1307: does the film's own placement (if any) allow `moment` — the film's CURRENT
    window-derived moment, from ``_current_moment`` — to fire for ``match_newly_qualified``/
    ``match_new_to_agent``? A film the person has placed on a later window should only alert when
    it reaches that window; their own Watch On outranks an agent's newly-qualifies/new-to-agent
    catch. Mirrors ``match()``'s own CAS-841/CAS-1237 gates exactly, with `announced` folded into
    the CAS-1237 side (a film still Upcoming has no window of its own to agree or disagree with a
    window-arrival test, but a stale Watch On set to Rent/Stream means the person has already
    moved past caring that it was announced). No placement row at all, or a moment this gate
    doesn't recognise: unchanged (fires) — same fail-open rule CAS-841 already uses for these two
    functions."""
    row = placements.get((str(user_id), str(movie_id)))
    if not row:
        return True
    if moment in WINDOW_ARRIVAL_MOMENTS:
        target_window = MOMENT_TO_WINDOW[moment]
        return (target_window in row["windows"]
                or _forward_matches(row["windows"], row["sources"], target_window))
    if moment == "announced" or moment in REMINDER_MOMENTS:
        current = _current_watch_on(placements, user_id, movie_id)
        return current is None or current == "in_cinema"
    return True


# --------------------------------------------------------------------------- #
# CAS-1343: v2 "one agent" per-style/per-window alert switches, plus hand-picked mood overrides
# --------------------------------------------------------------------------- #
# Moment -> the v2 agent's own `styles[style].al` window key (app_template.html's oneAgentAlerts/
# oneAgentMomentsOf) — hits_pvod folds into "rent" and the two cinema-opening reminders fold into
# "cinema", mirroring the front end's own alert_moments union exactly (Lee's 29 Oct 2026 moment
# map). A moment absent here (announced, newly_qualifies, new_to_agent) is untouched by this gate.
MOMENT_TO_AL_WINDOW = {
    "hits_cinema": "cinema", "opens_soon": "cinema", "past_opening_weekend": "cinema",
    "hits_rent": "rent", "hits_pvod": "rent",
    "hits_stream": "stream",
}


def _signup_date(value) -> Optional[str]:
    """CAS-2015: the ISO date (YYYY-MM-DD) part of a timestamp/date string, or None."""
    v = str(value or "")[:10]
    return v if len(v) == 10 and v[4] == "-" and v[7] == "-" else None


def one_agent_alerts(movie: dict, criteria: dict, window: str) -> bool:
    """Python mirror of app_template.html's `oneAgentAlerts(m, window)` — a v2 agent's per-style
    alert switch (CAS-2016): does ANY of this film's genres have `window` switched on in
    `criteria.styles[genre].al`? A plain lookup on the criteria object already in hand, with no
    score/taste arithmetic behind it — unlike compute_admission()'s own question, CAS-825's hand-
    porting caution does not apply here, the same reasoning agent_channels() above already relies
    on for its own plain lookup on `channelsLive`."""
    styles = criteria.get("styles") or {}
    for g in movie.get("genres") or []:
        style = styles.get(g)
        if style and (style.get("al") or {}).get(window):
            return True
    return False


# CAS-1466: a film's CURRENT window-derived moment (``_current_moment``) -> the v2 `al` window key
# for newly_qualifies / new_to_agent, which have no window moment of their own. upcoming (announced)
# and in_cinema -> cinema; pvod/rental -> rent; included_streaming -> stream; anything else -> None.
_CURRENT_MOMENT_TO_AL_WINDOW = {
    "announced": "cinema", "hits_cinema": "cinema",
    "hits_pvod": "rent", "hits_rent": "rent", "hits_stream": "stream",
}


def _v2_current_window_alerts(criteria: dict, record: dict, current_moment: Optional[str]) -> bool:
    """CAS-1466: for a v2 agent, does the film's main style have the alert switch ON for the window
    of its CURRENT status? False when the current status maps to no window. Non-v2 -> always True."""
    if criteria.get("v") != 2:
        return True
    window = _CURRENT_MOMENT_TO_AL_WINDOW.get(current_moment)
    return window is not None and one_agent_alerts(record, criteria, window)


# The account's own "Where & when you'll watch" defaults (app_template.html's watchPrefsDefaults())
# for the four windows WINDOW_TO_MOMENT names — in_cinema/rent/stream default on, premium (PVOD)
# defaults off (CAS-243, "the one window nobody should be opted into by default").
_WATCH_WINDOW_DEFAULT = {"in_cinema": True, "premium": False, "rent": True, "stream": True}


def window_enabled(watch_windows, window: str) -> bool:
    """Does the account watch `window` at all (`user_prefs.watch_windows[window].list`, CAS-532/
    1097)? Only ever asked here for a hand-picked film's window-arrival moment (below) — the
    ordinary agent-criteria path already has its own, per-film answer to this question via
    `film_watch` placement (CAS-841), which a hand-picked film deliberately skips."""
    row = (watch_windows or {}).get(window)
    if isinstance(row, dict):
        return bool(row.get("list", _WATCH_WINDOW_DEFAULT.get(window, True)))
    return _WATCH_WINDOW_DEFAULT.get(window, True)


def hand_picked_pairs(user_prefs_rows: dict, film_statuses: dict) -> set:
    """CAS-1343: {(user_id, movie_id)} for every film a person added by hand to one of their v2
    moods (`user_prefs.view.moods[*].in`, CAS-1341's mood-as-list model) — Lee's 29 Oct 2026
    decision that a hand-added film always alerts, whatever the agent's admission or that film's
    style/window alert switch say, EXCEPT a film the person has since watched or blocked, which is
    excluded here rather than left for `match()` to re-check per transition.

    user_prefs_rows : {user_id: user_prefs row} (store.fetch_user_prefs()'s own shape) — only the
                      `view` column is read here; every other key belongs to compute_admission()'s
                      own account_prefs build.
    film_statuses   : {user_id: [{movie_id, status}, ...]} — the same shape __main__.py already
                      builds for compute_admission()'s filmStatuses. CAS-183: a row here, whatever
                      its `status`, always means the film has been watched or blocked — there is no
                      third, opinion-free reason for a user_films row to exist.
    """
    opinioned: dict = {}
    for uid, rows in (film_statuses or {}).items():
        opinioned[str(uid)] = {str(r.get("movie_id")) for r in rows if r.get("movie_id") is not None}
    out = set()
    for uid, row in (user_prefs_rows or {}).items():
        view = (row or {}).get("view")
        moods = view.get("moods") if isinstance(view, dict) else None
        ids = set()
        for m in (moods or ()):
            if isinstance(m, dict) and m.get("v2"):
                ids.update(str(x) for x in (m.get("in") or ()) if x is not None)
        ids -= opinioned.get(str(uid), set())
        out.update((str(uid), mid) for mid in ids)
    return out


# --------------------------------------------------------------------------- #
# taste matching — CAS-825: a lookup into the REAL engine's own admission answer, not a second port
# --------------------------------------------------------------------------- #
def compute_admission(cascades: list, catalogues: dict, account_prefs: dict = None) -> dict:
    """Ask the shipped engine, ONCE, which films each active Cascade admits — the exact question
    app_template.html's own matchesCriteria answers, via admit_shim.mjs (which loads the built
    index.html through tests/js/engine.mjs's loadEngine(), CAS-231's proven no-browser harness).
    Replaces the old hand-ported field-by-field matcher, which had drifted from the app's real one
    and was admitting ~89% more films than the app itself would ever show (CAS-825 observation).

    cascades      : rows {id, user_id, criteria, ...} — same shape `match()` etc. already take.
    catalogues    : {snapshot_label: [movie dict, ...]} — e.g. {"today": [...], "yesterday": [...]}.
                    Every snapshot a caller will later ask about must be included; matches_criteria()
                    below can only answer for what was asked here.
    account_prefs : {user_id: {langs, subServices, storeServices, filmStatuses, servicesOnly}} — the
                    account-level facts matchesCriteria reads beyond an agent's own criteria (CAS-146
                    taste baseline, CAS-211 services, CAS-183 watched/blocked opinions, CAS-853's
                    "only show films on my services" switch). A user absent here gets the engine's own
                    permissive "never touched this" defaults, same as a device that has never opened
                    those screens.

    Returns {cascade_id: {snapshot_label: {movie_id str, ...}}}.
    """
    account_prefs = account_prefs or {}
    by_user: dict = {}
    for c in cascades:
        by_user.setdefault(str(c.get("user_id")), []).append(
            {"id": c["id"], "criteria": c.get("criteria") or {}})

    users = []
    for uid, agents in by_user.items():
        p = account_prefs.get(uid) or {}
        users.append({
            "userId": uid,
            "langs": p.get("langs"),
            "subServices": p.get("subServices") or [],
            "storeServices": p.get("storeServices") or [],
            "filmStatuses": p.get("filmStatuses") or [],
            "servicesOnly": bool(p.get("servicesOnly")),
            "agents": agents,
        })

    request = {"users": users, "catalogues": catalogues}
    proc = subprocess.run(
        ["node", str(_SHIM_PATH)], input=json.dumps(request), capture_output=True, text=True,
        encoding="utf-8", timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"admit_shim.mjs failed (exit {proc.returncode}): {proc.stderr.strip()}")
    try:
        result = json.loads(proc.stdout)
    except json.JSONDecodeError as err:
        raise RuntimeError(f"admit_shim.mjs produced invalid JSON: {err}\n{proc.stdout[:500]}") from err
    return {cid: {snap: set(ids) for snap, ids in snapshots.items()} for cid, snapshots in result.items()}


def compute_auto_placements(agent_films: list, cascades: list, today_movies: list,
                             account_prefs: dict = None) -> dict:
    """CAS-1097: ask the shipped engine, ONCE, which window each (cascade, movie) admission in
    `agent_films` earns right now — the same question recomputeFound's own placement block answers
    on the device (earnedWindowForScore/autoPlacementFor/autoPlacementForAdmission,
    app_template.html), via placement_shim.mjs. Same reasoning as compute_admission() above: a
    second, hand-ported copy of that score-threshold/standing-ladder arithmetic in Python is exactly
    the kind of drift CAS-825 fixed for admission itself.

    Only the single admitting agent lowest-ranked for a given (user, movie) is asked — the same
    _rank_key tie-break _resolve_owner (below) already uses to pick ONE owner for a film several of a
    user's agents admit — since a placement is only ever attributed to one agent's own watchMarkers.

    agent_films   : rows {user_id, cascade_id, movie_id, admission_score, ...} (store.fetch_agent_films()).
    cascades      : rows {id, user_id, criteria, ...} — same shape compute_admission() takes.
    today_movies  : the current catalogue (list of movie dicts) — placement reads the film's CURRENT
                    standing, never yesterday's.
    account_prefs : {user_id: {watchWindows, ...}} — only `watchWindows` (user_prefs.watch_windows,
                    "Where & when you'll watch") is read here; every other key is compute_admission()'s own.

    Returns {(user_id, movie_id): window_key} — one entry per admission that earns a placement (below
    every marker at admission answers nothing, same as the device's own `earned==null`, and is simply
    absent here). A cascade_id naming no cascade in `cascades` (an agent removed or soft-deleted
    elsewhere) is skipped — nothing to place it against.
    """
    account_prefs = account_prefs or {}
    cascade_by_id = {c["id"]: c for c in cascades}
    movies_by_id = {str(m.get("tmdb_id")): m for m in today_movies}
    rank_of = {c["id"]: _rank_key(c) for c in cascades}

    # One admission per (user, movie): the lowest-ranked cascade among this user's own agent_films
    # rows for that film, same tie-break _resolve_owner (below) uses for an ordinary admission.
    best: dict = {}
    for r in agent_films or ():
        cid = r.get("cascade_id")
        if cid not in cascade_by_id:
            continue
        key = (str(r.get("user_id")), str(r.get("movie_id")))
        cur = best.get(key)
        if cur is None or rank_of.get(cid, (float("inf"), "", "")) < rank_of.get(cur[0], (float("inf"), "", "")):
            best[key] = (cid, r)
    if not best:
        return {}

    by_user: dict = {}
    for (user_id, movie_id), (cid, r) in best.items():
        by_user.setdefault(user_id, []).append({
            "cascadeId": cid, "criteria": cascade_by_id[cid].get("criteria") or {},
            "movieId": movie_id, "admissionScore": r.get("admission_score"),
        })
    users = [{"userId": uid, "watchWindows": (account_prefs.get(uid) or {}).get("watchWindows"),
              "placements": placements} for uid, placements in by_user.items()]

    request = {"users": users, "movies": movies_by_id}
    proc = subprocess.run(
        ["node", str(_PLACEMENT_SHIM_PATH)], input=json.dumps(request), capture_output=True, text=True,
        encoding="utf-8", timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"placement_shim.mjs failed (exit {proc.returncode}): {proc.stderr.strip()}")
    try:
        result = json.loads(proc.stdout)
    except json.JSONDecodeError as err:
        raise RuntimeError(f"placement_shim.mjs produced invalid JSON: {err}\n{proc.stdout[:500]}") from err

    out: dict = {}
    for (user_id, movie_id), (cid, _r) in best.items():
        window = result.get(cid + "::" + movie_id)
        if window:
            out[(user_id, movie_id)] = window
    return out


def compute_scores(movie_ids) -> dict:
    """CAS-1196: ask the shipped engine, ONCE, for the Cascade score of every film named in
    `movie_ids` — the same question cascadeScore(m) answers for the app's own card (see
    score_shim.mjs). Same reasoning as compute_admission()/compute_auto_placements() above: the
    digest's score chip must read the exact figure the app would show, never a second hand-ported
    guess at it.

    movie_ids : an iterable of movie_id strings — every film any hit in this run's digests might
                show a score chip for.

    Returns {movie_id str: int|None} — None for a film the shipped catalogue doesn't score yet
    (cascadeScore's own -1 "no score" answer), never a fabricated number.
    """
    ids = sorted({str(mid) for mid in movie_ids})
    if not ids:
        return {}
    proc = subprocess.run(
        ["node", str(_SCORE_SHIM_PATH)], input=json.dumps({"movieIds": ids}), capture_output=True,
        text=True, encoding="utf-8", timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"score_shim.mjs failed (exit {proc.returncode}): {proc.stderr.strip()}")
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as err:
        raise RuntimeError(f"score_shim.mjs produced invalid JSON: {err}\n{proc.stdout[:500]}") from err


def synthesize_auto_watch_rows(auto_placements: dict, placed_keys: set) -> list:
    """CAS-1097: turn compute_auto_placements()'s answer into rows shaped exactly like film_watch's
    own — ready to merge straight into whatever `match()`'s film_watches argument already carries, so
    nothing downstream (match()/_film_watch_placements/the CAS-918 forward-match) needs to know this
    placement was synthesized rather than read off a real row.

    placed_keys : {(user_id, movie_id), ...} already covered by a REAL film_watch row with at least
    one window — manual always overrides (CAS-735), and a legacy pre-CAS-1096 auto row still wins
    too, untouched by this ticket, so a (user, movie) already in here is skipped entirely.
    """
    out = []
    for (user_id, movie_id), window in auto_placements.items():
        if (user_id, movie_id) in placed_keys:
            continue
        out.append({"user_id": user_id, "movie_id": movie_id,
                     "windows": [window], "sources": {window: "auto"}})
    return out


def matches_criteria(movie_id, cascade_id, snapshot: str, admission: dict) -> bool:
    """A lookup, not a recomputation (CAS-825): does `cascade_id` admit `movie_id` in `snapshot`,
    per the admission map compute_admission() already built for this run?"""
    return str(movie_id) in ((admission.get(cascade_id) or {}).get(snapshot) or ())


def service_ok(transition, criteria: dict) -> bool:
    """Streaming moments only fire when the arrival is on a service the Cascade named. If the
    Cascade names no services (criteria.services empty/absent), there is no service constraint.

    NB: the current front-end keeps the user's service list in device-local prefs, not in the
    Cascade, so criteria.services is usually absent -> streaming arrivals are not service-filtered.
    Populate criteria.services (list of service names) to switch that filtering on."""
    if transition.moment != "hits_stream":
        return True
    services = (criteria or {}).get("services") or []
    if not services:
        return True
    return any(s in services for s in (transition.services or []))


def suppressed_pairs(picks) -> set:
    """Normalise a personal-override list into the ``{(user_id, movie_id)}`` set ``match`` filters on.

    A "pick" row is one film one user has answered for, mirroring the front-end's ``cascade_notify``
    entry: ``{user_id, movie_id, state}`` where state is ``"mine"`` (My Pick — the user keeps it) or
    ``"off"`` (the user took it off, and it stays off). Only ``"off"`` suppresses. ``"mine"`` needs no
    rule here: a My Pick film the Cascade also matches would fire anyway, and one it does NOT match is
    kept surfaced by the app, not by an email the monitor was never going to send.
    """
    out = set()
    for p in picks or ():
        if not isinstance(p, dict):        # a JSON object instead of a list would iterate its keys as strings
            raise TypeError("picks must be a list of {user_id, movie_id, state} objects, "
                            f"got a {type(p).__name__} element")
        if (p.get("state") or "").lower() == "off":
            out.add((str(p.get("user_id")), str(p.get("movie_id"))))
    return out


def excluded_moments(prefs) -> dict:
    """Normalise the global alert-type exclude (CAS-103 AC4) into ``{user_id: {moment, ...}}``.

    A user can switch an alert TYPE off everywhere — "never alert me about Purchase" — and that
    preference outranks every one of their Cascades. `prefs` is an iterable of
    ``{user_id, excluded_moments: [...]}`` rows, or a plain ``{user_id: [moments]}`` mapping.

    Unknown moment names are kept rather than dropped: an exclude naming a moment we don't emit is
    inert, and silently discarding it would make a future rename fail open (i.e. start emailing
    about the very thing the user muted).
    """
    out: dict = {}
    if not prefs:
        return out
    items = prefs.items() if isinstance(prefs, dict) else (
        (p.get("user_id"), p.get("excluded_moments")) for p in prefs)
    for user_id, moments in items:
        if user_id is None:
            continue
        out.setdefault(str(user_id), set()).update(str(m) for m in (moments or ()) if m)
    return out


def pick_overrides(picks) -> dict:
    """{(user_id, movie_id): {"pinned_to": [...], "not_in": [...]}} from film_picks rows — CAS-279's
    hand-move IN/OUT lists (store.fetch_picks(), once its select carries pinned_to/not_in), read for
    CAS-925's cross-surface ownership below. A row naming neither list contributes nothing here; a
    plain "mine"/"off" answer is ``suppressed_pairs``'s half of the same table, not this one's."""
    out: dict = {}
    for p in picks or ():
        pinned = [str(x) for x in (p.get("pinned_to") or ()) if x]
        not_in = [str(x) for x in (p.get("not_in") or ()) if x]
        if not pinned and not not_in:
            continue
        out[(str(p.get("user_id")), str(p.get("movie_id")))] = {"pinned_to": pinned, "not_in": not_in}
    return out


def _resolve_owner(user_id, movie_id, user_cascades, admission, overrides, rank_of, firing_cascade_id):
    """CAS-925: which of a user's own ACTIVE cascades OWNS ``movie_id`` — the single-owner answer
    every surface (Moving, the email) must now agree on, mirroring the app's own ``filmOwnerCascade``:

      a. a hand-pin (``film_picks.pinned_to``) wins outright, whatever the ranks or criteria say
         (CAS-709: a pin always outranks rank and criteria) — the lowest ``_rank_key`` among the
         pinned cascades, if the film is pinned into more than one;
      b. otherwise the lowest ``_rank_key`` among ``user_cascades`` that ADMIT the film today,
         excluding any cascade the film has been hand-moved OUT of (``film_picks.not_in``, CAS-279);
      c. otherwise the firing agent — today's behaviour, for a film no other cascade of this user's
         would currently admit either.

    ``user_cascades`` is this user's own active cascades (a paused one is never a candidate — it is
    never even in the ``cascades`` list a real run passes in, see ``store.fetch_active_cascades``).
    The firing cascade is always one of ``user_cascades`` (it is the one that just produced this
    Hit), so (c) can only fail to resolve if the caller passes an incomplete list — in which case
    this returns ``None`` and the caller keeps the firing agent's own identity, same as before this
    ticket."""
    key = (str(user_id), str(movie_id))
    override = overrides.get(key) or {}
    pinned_to = set(override.get("pinned_to") or ())
    not_in = set(override.get("not_in") or ())

    if pinned_to:
        pinned = [c for c in user_cascades if c["id"] in pinned_to]
        if pinned:
            return min(pinned, key=lambda c: rank_of.get(c["id"], (float("inf"), "", "")))

    admitting = [c for c in user_cascades if c["id"] not in not_in
                 and matches_criteria(movie_id, c["id"], "today", admission)]
    if admitting:
        return min(admitting, key=lambda c: rank_of.get(c["id"], (float("inf"), "", "")))

    for c in user_cascades:
        if c["id"] == firing_cascade_id:
            return c
    return None


def _cascades_by_user(cascades) -> dict:
    """{user_id: [active cascade, ...]} — the candidate pool _resolve_owner picks (b) and (c) from."""
    out: dict = {}
    for c in cascades:
        if c.get("active", True):
            out.setdefault(str(c.get("user_id")), []).append(c)
    return out


def _rank_key(cascade: dict):
    """(order, created_at, id) sort key for one cascade, lower wins (CAS-784). The agent's rank
    lives at `criteria.order` (there is no `order` column — the front end persists it inside the
    jsonb, see app_template.html ~19074). A missing or non-numeric `order` never beats a numeric
    one, so it sorts as +inf; remaining ties break on `created_at`, then `id`."""
    order = (cascade.get("criteria") or {}).get("order")
    numeric = isinstance(order, (int, float)) and not isinstance(order, bool)
    return (order if numeric else float("inf"), str(cascade.get("created_at") or ""),
            str(cascade.get("id") or ""))


def _collapse_by_rank(hits: list, rank_of: dict) -> list:
    """CAS-784: one film, one agent, one line. Two hits sharing (user_id, movie_id, moment) —
    two active Cascades both catching the same film at the same moment — collapse to the single
    hit whose cascade has the lowest `_rank_key`, mirroring the app's own unpinned-ownership rule
    (CAS-709: a film belongs to its lowest-`.order` matching agent) so the email agrees with the
    screen about which agent "owns" the film."""
    best = {}
    for h in hits:
        key = (h.user_id, h.transition.movie_id, h.transition.moment)
        cur = best.get(key)
        if cur is None or rank_of.get(h.cascade_id, (float("inf"), "", "")) < \
                rank_of.get(cur.cascade_id, (float("inf"), "", "")):
            best[key] = h
    return list(best.values())


def match(cascades: list, transitions: list, already=None, admission=None, suppressed=None,
          excluded=None, film_watches=None, placement_counts=None, picks=None,
          hand_picked=None, watch_windows=None, user_created=None, sub_services=None,
          opinioned=None) -> dict:
    """Return {user_id: [Hit, ...]} — one entry per (cascade, transition) that fires and hasn't
    been sent before.

    cascades    : rows {id, user_id, name, criteria, alert_moments, active}
    transitions : list of Transition (from compute_transitions)
    already     : iterable of (cascade_id, movie_id, moment) already in the notifications ledger
    admission   : {cascade_id: {"today": {movie_id, ...}}} from compute_admission() (CAS-825) —
                  transitions describe today's catalogue, so only the "today" snapshot is read here.
                  None/missing admits nothing (fails closed, same as an unrecognised cascade_id).
    suppressed  : iterable of (user_id, movie_id) the user has turned OFF by hand (see
                  ``suppressed_pairs``). The personal override outranks the Cascade: it goes on
                  matching the film and we go on saying nothing about it, every run, until the user
                  changes their mind. Empty/None -> nothing is suppressed.
    excluded    : {user_id: {moment, ...}} of alert TYPES the user has muted globally in
                  Preferences (see ``excluded_moments``). Like `suppressed`, it outranks the
                  Cascade — a muted type never fires for that user, whatever their Cascades say.
                  Empty/None -> nothing is globally muted.
    film_watches : iterable of {user_id, movie_id, windows, sources} — the `film_watch` table
                  (CAS-484/CAS-726). CAS-841: a window-arrival moment (hits_cinema/hits_pvod/
                  hits_rent/hits_stream) fires when that moment's own window is present in the
                  film's placement for that user, OR (CAS-918) every window the film IS placed in
                  is an auto placement (`sources`, `{window: "auto"|"manual"}`, CAS-726) strictly
                  earlier than that moment's window — the overnight-rollover case where a film
                  moved e.g. Rent -> Stream because it reached Stream unwatched, but the app's own
                  placement pass hasn't written the new window yet. A manual placement never
                  forward-matches this way. Any other window-arrival moment for the film is
                  skipped. A film with no row here (or an empty `windows`) skips EVERY
                  window-arrival moment for it — fail closed, the app would not have shown it in
                  that tab either. newly_qualifies and new_to_agent are never gated by this.
                  CAS-1237: opens_soon/past_opening_weekend ARE gated, but the other way around —
                  they skip only once a row exists AND its current Watch On (see
                  ``_current_watch_on``) is past cinema; a film with no row here still gets the
                  reminder, same as always. None/missing behaves as "nothing is placed anywhere".
    placement_counts : an optional dict this call increments in place, so a caller can report the
                  size of CAS-841's effect: "no_placement" for a hit skipped because the film has
                  no placement row (or an empty one), "wrong_window" for a hit skipped because the
                  film IS placed, just not in the window this moment maps to. Omit to not count.
    picks       : the film_picks rows (see store.fetch_picks) carrying CAS-279's hand-move
                  pinned_to/not_in lists — CAS-925: every Hit is attributed to the film's OWNER
                  (see _resolve_owner), not necessarily the cascade whose moment fired it, so the
                  email names the same agent Moving does. None/missing -> no pins or moves, and a
                  Hit's owner is whichever of the user's cascades has the lowest rank among those
                  admitting the film (or the firing cascade itself, failing that).
    hand_picked : iterable of (user_id, movie_id) (see ``hand_picked_pairs``) — CAS-1343: a film a
                  person added by hand to one of their v2 moods. For a user's v2 cascade
                  (``criteria.v == 2``) only, a window-arrival moment for one of these pairs fires
                  regardless of admission, service, placement or that film's own per-style alert
                  switch — only a globally muted moment type, or the account not watching that
                  window at all (``watch_windows`` below), still silences it. None/missing -> no
                  hand-picked overrides, today's behaviour for every account.
    watch_windows : {user_id: the account's `user_prefs.watch_windows`} — read only for a
                  ``hand_picked`` pair's own window-enabled check (see ``window_enabled``); the
                  ordinary agent-criteria path keeps answering that question from ``film_watches``
                  (CAS-841), as it always has. None/missing -> every window reads as its own
                  engine-matching default (see ``window_enabled``).
    user_created : {user_id: auth.users.created_at} — CAS-2015: for a v2 account, `announced` is not
                  sent for a film already upcoming before the account existed (its window_dates
                  "upcoming" stamp is earlier than the sign-up day): the day +1 catch-up stood in
                  for it. None/missing -> that rule is not applied.
    sub_services : {user_id: [service name, ...]} — CAS-2042: the member's own `user_prefs.sub_services`.
                  A film with a MANUAL Cinema/Premium/Rent placement also fires `hits_stream` when it
                  reaches streaming on one of these (in addition to the window they chose). None ->
                  the rule never fires.
    opinioned   : iterable of (user_id, movie_id) the member has watched or blocked (user_films rows)
                  — CAS-2042: such a film never gets the manual-placement streaming alert.

    CAS-784: when two of a user's active Cascades both catch the same film at the same moment,
    only one Hit survives — since CAS-925 both would already be attributed to the same owner, this
    is now mostly a de-dupe of two identical-looking Hits rather than a choice between two agents.
    """
    seen = set(already or ())
    off = {(str(u), str(m)) for u, m in (suppressed or ())}
    muted = excluded_moments(excluded)
    admission = admission or {}
    placements = _film_watch_placements(film_watches)
    rank_of = {c["id"]: _rank_key(c) for c in cascades}
    overrides = pick_overrides(picks)
    cascades_by_user = _cascades_by_user(cascades)
    hand_picked = {(str(u), str(m)) for u, m in (hand_picked or ())}
    watch_windows = watch_windows or {}
    own_services = {str(u): set(v or ()) for u, v in (sub_services or {}).items()}
    opinioned = {(str(u), str(m)) for u, m in (opinioned or ())}
    by_user: dict = {}

    for c in cascades:
        if not c.get("active", True):
            continue
        moments = set(c.get("alert_moments") or [])
        # CAS-2014: a v2 agent's stored alert_moments never carries the two cinema-opening reminders
        # (oneAgentMomentsOf only unions window arrivals), but a Cinema alert covers the whole journey
        # to cinema (Lee, 23 Nov 2026). Derive them here from the styles' own `al.cinema` switches so
        # existing accounts benefit without re-saving; the per-film style gate below still decides.
        if (c.get("criteria") or {}).get("v") == 2 and any(
                isinstance(s, dict) and (s.get("al") or {}).get("cinema")
                for s in ((c.get("criteria") or {}).get("styles") or {}).values()):
            moments |= REMINDER_MOMENTS
        # The global exclude is applied to the Cascade's own list, so everything downstream —
        # the de-dupe key, the ledger, the digest — simply never sees a muted moment.
        moments -= muted.get(str(c["user_id"]), set())
        criteria = c.get("criteria") or {}
        is_v2 = criteria.get("v") == 2
        signup = _signup_date((user_created or {}).get(str(c["user_id"])))
        for t in transitions:
            uid = str(c["user_id"])
            if (uid, str(t.movie_id)) in off:
                continue                                    # your answer outranks your Cascade
            # CAS-1343: a film hand-added to this account's v2 mood list alerts on every window-
            # arrival moment for a window the account watches, skipping admission, the per-style
            # alert switch, and the usual film_watch placement gate entirely (Lee's 29 Oct 2026
            # decision) — but a globally muted moment type still silences it, same as everywhere
            # else.
            hand = (is_v2 and (uid, str(t.movie_id)) in hand_picked
                    and t.moment in MOMENT_TO_WINDOW and t.moment not in muted.get(uid, set())
                    and window_enabled(watch_windows.get(uid), MOMENT_TO_WINDOW[t.moment]))
            # CAS-2014: a hand-set Cinema alert on a film (a manual in_cinema film_watch) carries the
            # cinema-opening reminders for a v2 account whatever the film's genre style says.
            hand_cinema = False
            if is_v2 and t.moment in REMINDER_MOMENTS and t.moment not in muted.get(uid, set()):
                prow = placements.get((uid, str(t.movie_id)))
                hand_cinema = bool(prow and "in_cinema" in prow["windows"]
                                   and prow["sources"].get("in_cinema") == "manual")
            # CAS-2042: a hand-set Cinema/Premium/Rent placement also alerts when the film first reaches
            # streaming on one of the member's OWN services (the window they chose still alerts as
            # before). Never/Watched films (off / opinioned) get nothing.
            hand_stream = False
            if t.moment == "hits_stream" and t.moment not in muted.get(uid, set())                     and (uid, str(t.movie_id)) not in opinioned:
                prow = placements.get((uid, str(t.movie_id)))
                hand_stream = bool(
                    prow and any(w in prow["windows"] and prow["sources"].get(w) == "manual"
                                 for w in ("in_cinema", "premium", "rent"))
                    and own_services.get(uid, set()) & set(t.services or ()))
            if not hand and not hand_cinema and not hand_stream:
                if t.moment not in moments:
                    continue
                if not matches_criteria(t.movie_id, c["id"], "today", admission):
                    continue
                if not service_ok(t, criteria):
                    continue
                # CAS-1343: alert_moments (above) is only the UNION of every style's own window
                # switches (app_template.html's oneAgentMomentsOf) — this is the finer, per-style
                # answer for the film actually in hand ("Sci-fi can list almost everything yet
                # alert only at the cinema", Lee's own words).
                if is_v2 and t.moment in MOMENT_TO_AL_WINDOW and \
                        not one_agent_alerts(t.movie, criteria, MOMENT_TO_AL_WINDOW[t.moment]):
                    continue
                if is_v2 and t.moment == "announced":
                    # CAS-2015: announced follows the film's genre's cinema alert, and never fires
                    # for a film that was already upcoming when the account was created.
                    if not one_agent_alerts(t.movie, criteria, "cinema"):
                        continue
                    up = _signup_date(((t.movie.get("window_dates") or {}).get("upcoming")))
                    if signup and up and up < signup:
                        continue
                if t.moment in REMINDER_MOMENTS or t.moment == "announced":
                    current = _current_watch_on(placements, c["user_id"], t.movie_id)
                    if current is not None and current != "in_cinema":
                        continue                                # already placed past cinema — no reminder
                if t.moment in WINDOW_ARRIVAL_MOMENTS:
                    row = placements.get((str(c["user_id"]), str(t.movie_id)))
                    if not row:
                        if placement_counts is not None:
                            placement_counts["no_placement"] = placement_counts.get("no_placement", 0) + 1
                        continue
                    target_window = MOMENT_TO_WINDOW[t.moment]
                    if target_window not in row["windows"] and \
                            not _forward_matches(row["windows"], row["sources"], target_window):
                        if placement_counts is not None:
                            placement_counts["wrong_window"] = placement_counts.get("wrong_window", 0) + 1
                        continue
            # CAS-1294: resolve the OWNER before the de-dupe check. The ledger's unique constraint
            # is (cascade_id, movie_id, moment) on the row actually written — notification_row()
            # always writes `owner["id"]`, never the firing cascade's — so the de-dupe key must be
            # the same shape, or a different cascade re-attributing to an already-alerted owner
            # (CAS-925) can never see that owner was already told, and fires a ledger-rejected repeat.
            owner = _resolve_owner(c["user_id"], t.movie_id, cascades_by_user.get(str(c["user_id"]), []),
                                   admission, overrides, rank_of, c["id"]) or c
            key = (owner["id"], t.movie_id, t.moment)
            if key in seen:
                continue
            seen.add(key)   # guard against two cascades re-attributing to the same owner this run
            owner_criteria = owner.get("criteria") or {}
            by_user.setdefault(c["user_id"], []).append(
                Hit(user_id=c["user_id"], cascade_id=owner["id"],
                    cascade_name=owner.get("name", "My Cascade"), transition=t,
                    channels=agent_channels(owner_criteria),
                    rank=rank_of.get(owner["id"], rank_of[c["id"]])))
    return {uid: _collapse_by_rank(hits, rank_of) for uid, hits in by_user.items()}


# --------------------------------------------------------------------------- #
# CAS-602: a film already held in BOTH catalogues that newly qualifies for an agent — no catalogue
# transition to hang this off, since the film was already there.
# --------------------------------------------------------------------------- #
_MOMENT_FOR_STATUS = dict((status, moment) for moment, status in _STATUS_MOMENTS)


def _current_moment(record: dict) -> Optional[str]:
    """The moment ``newly_qualifies`` maps to for one movie record: the mapped moment of its own
    CURRENT window (the highest-ranked member of its `status`, via poc_pipeline.tier_rank), or
    "announced" for a film still `upcoming`. None if the record carries no recognised window."""
    ranked = [(tier_rank([s]), s) for s in (record.get("status") or [])]
    ranked = [(r, s) for r, s in ranked if r >= 0]
    if not ranked:
        return None
    window = max(ranked)[1]
    if window == "upcoming":
        return "announced"
    return _MOMENT_FOR_STATUS.get(window)


def match_newly_qualified(cascades: list, prev_movies: list, today_movies: list, already=None,
                          admission=None, suppressed=None, excluded=None, covered=None,
                          picks=None, film_watches=None, placement_counts=None) -> dict:
    """Return {user_id: [Hit, ...]} for a film present in both catalogues whose own attributes
    changed so it now matches an active Cascade's criteria and did NOT match yesterday (Lee's rule,
    2026-08-24) — an IMDb rating crossing the bar, a metacritic score/award/gross arriving, a genre
    or age-rating correction. Re-running the SAME criteria against both records is deliberate:
    editing an agent's criteria must never make its whole existing list "newly qualify" at once.

    Fires only for the moment the film's CURRENT window maps to — the same Alert toggle a real
    window transition for this film would use, per Lee's decision that this needs no new toggle —
    and only when that moment is one the Cascade's `alert_moments` actually asks for. The Hit it
    produces always carries ``Transition(moment="newly_qualifies", ...)`` so its ledger row and
    de-dupe key are distinct from a window transition for the same film.

    prev_movies / today_movies : lists of movie records (poc_pipeline shape).
    already, suppressed, excluded : same meaning as in ``match()``.
    admission           : {cascade_id: {"today": {...}, "yesterday": {...}}} from compute_admission()
                          (CAS-825) — both snapshots are read here, since "newly" means "admitted
                          today, was not admitted in this same film's yesterday record".
    covered            : iterable of (user_id, movie_id) already alerted THIS run by ``match()`` —
                         a real window transition landing the same day as this film's own
                         newly-qualifies wins; the newly-qualifies hit for that pair is dropped
                         (CAS-796), the same shape ``match_new_to_agent``'s `covered` param uses.
                         Keyed by user_id rather than the firing cascade's own id: CAS-925 can
                         re-attribute a Hit to a different (lower-ranked) owner cascade than the one
                         whose criteria actually changed, so two different cascades of the same user
                         transitioning on the same film both resolve to the same owner — a
                         cascade_id-keyed set would miss that (CAS-1041).
    picks              : same film_picks rows ``match()`` takes (CAS-925) — a Hit here is attributed
                         to the film's owner exactly as ``match()``'s are.
    film_watches       : same film_watch rows ``match()`` takes (CAS-841/CAS-1097) — CAS-1307: a
                         placement row for (user, film) outranks this film's own `moment` here too,
                         via `_own_watch_on_ok`, the same test ``match()`` applies to a real window
                         transition for the same film. None/missing -> no placement row for anyone,
                         so nothing is gated (today's behaviour, unchanged).
    placement_counts   : same optional dict ``match()`` increments in place (CAS-841) — CAS-1307
                         adds "own_watch_on" here for a hit this gate suppresses.

    CAS-784: same one-film-one-agent collapse as ``match()`` — see its docstring.
    """
    prev_by_id = {str(m.get("tmdb_id")): m for m in prev_movies}
    today_by_id = {str(m.get("tmdb_id")): m for m in today_movies}
    seen = set(already or ())
    off = {(str(u), str(m)) for u, m in (suppressed or ())}
    muted = excluded_moments(excluded)
    admission = admission or {}
    placements = _film_watch_placements(film_watches)
    rank_of = {c["id"]: _rank_key(c) for c in cascades}
    overrides = pick_overrides(picks)
    cascades_by_user = _cascades_by_user(cascades)
    covered = set(covered or ())
    by_user: dict = {}

    for c in cascades:
        if not c.get("active", True):
            continue
        moments = set(c.get("alert_moments") or [])
        moments -= muted.get(str(c["user_id"]), set())
        if not moments:
            continue
        criteria = c.get("criteria") or {}
        for mid, today_record in today_by_id.items():
            prev_record = prev_by_id.get(mid)
            if prev_record is None:
                continue                       # a first sighting is `announced`'s job, not this one
            if (str(c["user_id"]), mid) in off:
                continue                       # your answer outranks your Cascade
            if (str(c["user_id"]), mid) in covered:
                continue                       # a real window transition this run wins (CAS-796)
            if matches_criteria(mid, c["id"], "yesterday", admission):
                continue                       # already matched yesterday -> not a NEW qualification
            if not matches_criteria(mid, c["id"], "today", admission):
                continue                       # still doesn't match today
            moment = _current_moment(today_record)
            if moment is None or moment not in moments:
                continue
            if not _v2_current_window_alerts(criteria, today_record, moment):
                continue                       # CAS-1466: the film's own style/window switch is off
            if not _own_watch_on_ok(placements, c["user_id"], mid, moment):
                if placement_counts is not None:
                    placement_counts["own_watch_on"] = placement_counts.get("own_watch_on", 0) + 1
                continue                       # CAS-1307: the user's own Watch On outranks this
            services, price = _detail_for(moment, today_record)
            probe = Transition(mid, today_record.get("title", ""), moment,
                               services=services, price=price, movie=today_record)
            if not service_ok(probe, criteria):
                continue
            # CAS-1294: key the de-dupe on the OWNER, not the firing cascade — see match()'s own
            # comment above the equivalent line; the ledger row below is always written under
            # `owner["id"]`.
            owner = _resolve_owner(c["user_id"], mid, cascades_by_user.get(str(c["user_id"]), []),
                                   admission, overrides, rank_of, c["id"]) or c
            key = (owner["id"], mid, "newly_qualifies")
            if key in seen:
                continue
            seen.add(key)
            t = Transition(mid, today_record.get("title", ""), "newly_qualifies",
                          services=services, price=price, movie=today_record)
            owner_criteria = owner.get("criteria") or {}
            by_user.setdefault(c["user_id"], []).append(
                Hit(user_id=c["user_id"], cascade_id=owner["id"],
                    cascade_name=owner.get("name", "My Cascade"), transition=t,
                    channels=agent_channels(owner_criteria),
                    rank=rank_of.get(owner["id"], rank_of[c["id"]])))
    return {uid: _collapse_by_rank(hits, rank_of) for uid, hits in by_user.items()}


# --------------------------------------------------------------------------- #
# CAS-785: a film first appearing on an agent — unless the appearance was the user's own doing
# --------------------------------------------------------------------------- #
def _parse_dt(value):
    """Parse a timestamp that may arrive as an ISO string (Supabase's `updated_at`) or an
    already-a-datetime (fixtures/tests). None for anything missing or unparsable — never raises;
    the caller treats "can't prove this agent is stable" the same as "it isn't"."""
    if isinstance(value, _dt.datetime):
        return value if value.tzinfo else value.replace(tzinfo=_dt.timezone.utc)
    if not value:
        return None
    s = str(value)
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        parsed = _dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=_dt.timezone.utc)


def match_new_to_agent(cascades: list, prev_movies: list, today_movies: list, previous_run_start,
                       already=None, admission=None, suppressed=None, excluded=None,
                       covered=None, picks=None, film_watches=None, placement_counts=None) -> dict:
    """Return {user_id: [Hit, ...]} for CAS-785's first-appearance moment: a film present in both
    catalogues that matches an active Cascade's criteria today and did NOT match it yesterday —
    the same test ``match_newly_qualified`` makes — fired ONLY when the Cascade itself has been
    stable across that comparison: its ``updated_at`` predates ``previous_run_start``. A Cascade
    edited since then produces nothing here for this run (Lee's 2026-08-24 rule: an edit must
    never fire the user's whole list); the alert is not deferred to a later run.

    Unlike ``newly_qualifies``, this does not ride a window's own moment (``hits_rent`` etc.) — it
    is its own moment, gated only by the global excluded-moments mute, so it can tell a user their
    agent gained a film even when they have no WINDOW alerts switched on for it. CAS-1198: the
    agent's own Alerts switch is a separate, stronger mute than any window — read off
    ``criteria.alertsOn`` (missing counts as on, for a row not yet corrected to carry it) rather
    than ``alert_moments``, which this function otherwise ignores by design.

    previous_run_start : datetime — the start of the run before this one. Missing/unparsable
                         `updated_at` counts as "not proven stable" (fails closed, same caution as
                         the edit-window check itself).
    covered            : iterable of (user_id, movie_id) already alerted THIS run by match() /
                         match_newly_qualified() — a real window transition landing the same day as
                         a first appearance still produces ONE alert, not two (CAS-785 AC1c). Keyed
                         by user_id, not the firing cascade's own id — see match_newly_qualified's
                         `covered` docstring for why (CAS-1041).
    already, suppressed, excluded : same meaning as match_newly_qualified.
    admission          : same {cascade_id: {"today": {...}, "yesterday": {...}}} shape as
                         match_newly_qualified takes (CAS-825) — both snapshots are read here too.
    picks              : same film_picks rows ``match()`` takes (CAS-925) — a Hit here is attributed
                         to the film's owner exactly as ``match()``'s are.
    film_watches       : same film_watch rows ``match()`` takes (CAS-841/CAS-1097) — CAS-1307: a
                         placement row for (user, film) outranks a first appearance too, via
                         `_own_watch_on_ok` applied to the film's own CURRENT window-derived moment
                         (from `_current_moment`, same as `match_newly_qualified`) even though this
                         function's own fired moment is always "new_to_agent" rather than that
                         moment itself. None/missing -> no placement row for anyone, unchanged.
    placement_counts   : same optional dict ``match()`` increments in place (CAS-841) — CAS-1307
                         adds "own_watch_on" here for a hit this gate suppresses.
    """
    prev_by_id = {str(m.get("tmdb_id")): m for m in prev_movies}
    today_by_id = {str(m.get("tmdb_id")): m for m in today_movies}
    seen = set(already or ())
    off = {(str(u), str(m)) for u, m in (suppressed or ())}
    muted = excluded_moments(excluded)
    admission = admission or {}
    placements = _film_watch_placements(film_watches)
    rank_of = {c["id"]: _rank_key(c) for c in cascades}
    overrides = pick_overrides(picks)
    cascades_by_user = _cascades_by_user(cascades)
    covered = set(covered or ())
    by_user: dict = {}

    for c in cascades:
        if not c.get("active", True):
            continue
        if "new_to_agent" in muted.get(str(c["user_id"]), set()):
            continue
        if not (c.get("criteria") or {}).get("alertsOn", True):
            continue                       # CAS-1198: this agent's own Alerts switch is off
        updated_at = _parse_dt(c.get("updated_at"))
        if updated_at is None or updated_at >= previous_run_start:
            continue                       # edited inside the window, or unprovable -> silent
        for mid, today_record in today_by_id.items():
            if (str(c["user_id"]), mid) in covered:
                continue                   # already alerted this run some other way
            prev_record = prev_by_id.get(mid)
            if prev_record is None:
                continue                   # a first sighting is announced's job, not this one
            if (str(c["user_id"]), mid) in off:
                continue                   # your answer outranks your Cascade
            if matches_criteria(mid, c["id"], "yesterday", admission):
                continue                   # already matched yesterday -> not a first appearance
            if not matches_criteria(mid, c["id"], "today", admission):
                continue                   # still doesn't match today
            # CAS-1466: v2 agents' per-style alert switch for the film's CURRENT window.
            if not _v2_current_window_alerts(c.get("criteria") or {}, today_record,
                                             _current_moment(today_record)):
                continue
            # CAS-1307: gate on the film's own CURRENT window-derived moment, not the "new_to_agent"
            # moment this Hit will actually carry — the same question CAS-841/CAS-1237 ask of a real
            # window transition for this film, asked here of a first-appearance one instead.
            if not _own_watch_on_ok(placements, c["user_id"], mid, _current_moment(today_record)):
                if placement_counts is not None:
                    placement_counts["own_watch_on"] = placement_counts.get("own_watch_on", 0) + 1
                continue
            # CAS-1294: key the de-dupe on the OWNER, not the firing cascade — see match()'s own
            # comment above the equivalent line; the ledger row below is always written under
            # `owner["id"]`.
            owner = _resolve_owner(c["user_id"], mid, cascades_by_user.get(str(c["user_id"]), []),
                                   admission, overrides, rank_of, c["id"]) or c
            key = (owner["id"], mid, "new_to_agent")
            if key in seen:
                continue
            seen.add(key)
            t = Transition(mid, today_record.get("title", ""), "new_to_agent", movie=today_record)
            owner_criteria = owner.get("criteria") or {}
            by_user.setdefault(c["user_id"], []).append(
                Hit(user_id=c["user_id"], cascade_id=owner["id"],
                    cascade_name=owner.get("name", "My Cascade"), transition=t,
                    channels=agent_channels(owner_criteria),
                    rank=rank_of.get(owner["id"], rank_of[c["id"]])))
    return {uid: _collapse_by_rank(hits, rank_of) for uid, hits in by_user.items()}


# --------------------------------------------------------------------------- #
# delivery preferences (CAS-185)
# --------------------------------------------------------------------------- #
# A user who has never opened the notify screen has no row, and that is not the same as
# "wants nothing": the app's own default is in-app on, email off, which is what these say.
PREFS_DEFAULT = {"in_app": True, "email_on": False, "email_address": None, "excluded_moments": []}


def agent_channels(criteria: dict) -> Optional[dict]:
    """CAS-244: {in_app, email} for one agent, or None if it has never been asked.

    The front end writes `channelsLive` — the RESOLVED answer, account permission already applied — precisely
    so this function never has to know anything about the account. Its own `channels` field holds the raw
    per-agent answer and is deliberately not read here: a channel the account has switched off must not be
    deliverable just because the agent still remembers wanting it.
    """
    live = (criteria or {}).get("channelsLive")
    if not isinstance(live, dict):
        return None
    return {"in_app": bool(live.get("inApp", True)), "email": bool(live.get("email", True))}


def prefs_for(prefs: dict, user_id: str) -> dict:
    """The delivery preferences that apply to one user, defaults filled in."""
    row = (prefs or {}).get(str(user_id)) or {}
    out = dict(PREFS_DEFAULT)
    for k in out:
        if row.get(k) is not None:
            out[k] = row[k]
    return out


def delivery_plan(pref: dict, email) -> str:
    """What actually happens for one user on one run: "email", "inapp", "none" or "wait".

    There are two deliveries and they fail differently, so the decision is stated once, here,
    rather than inline in the run loop where the ledger write also lives:

      email — the user asked for it and we have an address. The ledger is written only after the
              send succeeds, so a failure is retried next run rather than silently marked done.
      inapp — the ledger row IS the delivery. Nothing can fail, so it is written outright.
      wait  — they asked for email and we have no address. Writing the ledger would mark the
              alert delivered when nobody was told, so we write nothing and try again tomorrow.
      none  — both channels off. Nothing sent AND nothing written: switching notifications on
              later must not be met with silence about the thing that just happened.
    """
    pref = pref or {}
    if pref.get("email_on"):
        return "email" if email else "wait"
    return "inapp" if pref.get("in_app") else "none"


def excludes_from_prefs(prefs: dict) -> dict:
    """{user_id: {moment, ...}} from a notify_prefs map — the same shape excluded_moments()
    produces, so match() takes either without caring where the mute came from."""
    return excluded_moments({u: (r or {}).get("excluded_moments") or [] for u, r in (prefs or {}).items()})


def notification_rows(by_user: dict) -> list:
    """Flatten the match result into rows for the notifications ledger."""
    rows = []
    for hits in by_user.values():
        for h in hits:
            rows.append(h.notification_row())
    return rows


# --------------------------------------------------------------------------- #
# per-film "Watch it" ticks (CAS-484) — a second, agent-independent source
# --------------------------------------------------------------------------- #
# WINDOW_TO_MOMENT (window key, as ticked on the film's Watch-it control, app_template.html's
# WATCH_LEVEL_KEYS -> the moment it arms) now lives above, near compute_admission — CAS-841 made
# match() a second reader of it.
def match_film_watches(watches, transitions, already=None, cascade_hits=None, excluded=None,
                       suppressed=None) -> dict:
    """Return {user_id: [Hit, ...]} for per-film Watch-it ticks (CAS-484) — hits that owe nothing
    to any Cascade's own criteria or bell. A tick arms an alert for THAT film reaching THAT window
    full stop, so unlike ``match()`` there is no taste/criteria/service test here at all.

    watches    : rows {user_id, movie_id, windows: [window_key, ...]} (the `film_watch` table).
    already    : {(user_id, movie_id, moment)} already delivered via THIS path — read separately
                 from match()'s cascade-keyed `already` because these ledger rows carry a null
                 cascade_id, which the (cascade_id, movie_id, moment) unique constraint alone does
                 not de-dupe across users (see store.fetch_watch_notification_keys).
    cascade_hits : {(user_id, movie_id, moment)} already produced by match() THIS run. A film
                 covered by both an agent's bell and a per-film tick must fire once, not twice
                 (CAS-484 AC3) — call match() first and pass its keys here.
    excluded   : the same {user_id: {moment, ...}} global mute match() takes — a muted alert TYPE
                 outranks a per-film tick exactly as it outranks a Cascade.
    suppressed : the same {(user_id, movie_id)} personal-override set match() takes (see
                 ``suppressed_pairs``) — CAS-788: a watched or blocked film clears its own tick on
                 the way through the app, but a stale row from before that clear must not still
                 fire here.
    """
    seen = set(already or ())
    covered = set(cascade_hits or ())
    muted = excluded_moments(excluded)
    off = {(str(u), str(m)) for u, m in (suppressed or ())}
    by_movie: dict = {}
    for t in transitions:
        by_movie.setdefault(str(t.movie_id), []).append(t)

    by_user: dict = {}
    for w in watches or ():
        user_id = str(w.get("user_id"))
        movie_id = str(w.get("movie_id"))
        if (user_id, movie_id) in off:
            continue
        moments = {WINDOW_TO_MOMENT[k] for k in (w.get("windows") or ()) if k in WINDOW_TO_MOMENT}
        moments -= muted.get(user_id, set())
        if not moments:
            continue
        for t in by_movie.get(movie_id, ()):
            if t.moment not in moments:
                continue
            key = (user_id, movie_id, t.moment)
            if key in seen or key in covered:
                continue
            seen.add(key)
            by_user.setdefault(user_id, []).append(
                Hit(user_id=user_id, cascade_id=None, cascade_name="Your picks", transition=t))
    return by_user
