"""CAS-1567 / CAS-2026: the day-7 recap - "Your first week with Cascade".

Who: every account whose sign-up was exactly RECAP_DAY Sydney calendar days before the 17:00 email phase's own
Sydney date, once. "Once" is durable - the member's recap batch for that Sydney date (kind `recap`) has
`emailed_at` set (monitor.batches) - never a run-local flag; a failed send leaves it unstamped, so a re-run the
same day retries and a later day never sends one (day 8 is not day 7).

What (CAS-2026: a SNAPSHOT of what Cascade is watching, never a relist of the week's alerts):
  genres  the genres the member has alerts switched on for, with which windows (Cinema / Rent / Stream)
  films   the films the member switched an alert on for by hand, each with the window it waits for and where
          the film is now

It is its own batch and its own email: a same-night window alert keeps its own alert batch and its own alert
email, and the recap never touches either. The recap batch holds no ledger rows (it names no alert), has no push
(Lee, 25 Nov 2026), and `emailed_at` is stamped on it only after the send.
"""
from __future__ import annotations

import datetime as _dt

from .answer_links import WATCHED
from .batches import ensure_batch, sydney_date

RECAP_DAY = 7
RECAP_MOMENT = "recap"   # historic ledger moment of the pre-CAS-2026 recap rows; still excluded from alert counts
RATING_KEYS = frozenset(d["key"] for d in WATCHED)   # the app's own five Watched keys (monitor.tasteline reads it)
RECAP_HEADLINE = "Your first week with Cascade"

# film_watch window key -> the member-facing word; one order everywhere.
WINDOW_LABELS = {"in_cinema": "Cinema", "premium": "Rent", "rent": "Rent", "stream": "Stream"}
AL_LABELS = (("cinema", "Cinema"), ("rent", "Rent"), ("stream", "Stream"))


def _sydney_day(ts) -> _dt.date:
    return _dt.date.fromisoformat(sydney_date(ts))


def due_users(store, now: _dt.datetime) -> list:
    """Members owed the recap in this run: signed up RECAP_DAY Sydney days ago, and not already recapped.
    A store that cannot say when accounts were created owes nobody (never guesses)."""
    fn = getattr(store, "fetch_user_created_at", None)
    if not callable(fn):
        return []
    today = _sydney_day(now)
    out = []
    for uid, raw in sorted((fn() or {}).items()):
        if not raw:
            continue
        try:
            signed_up = _sydney_day(str(raw))
        except ValueError:
            continue
        if (today - signed_up).days != RECAP_DAY:
            continue
        fetch = getattr(store, "fetch_alert_batch", None)
        batch = fetch(uid, today.isoformat(), recap=True) if callable(fetch) else None
        if batch and batch.get("kind") == "recap" and batch.get("emailed_at"):
            continue
        out.append(str(uid))
    return out


def _window_words(keys) -> list:
    """Member-facing window words for film_watch keys, de-duplicated, in Cinema / Rent / Stream order."""
    words = {WINDOW_LABELS[k] for k in keys if k in WINDOW_LABELS}
    return [w for w in ("Cinema", "Rent", "Stream") if w in words]


def where_now(movie: dict) -> str:
    """Where a film is right now, from the catalogue's own status list ("" when the catalogue does not know)."""
    status = set((movie or {}).get("status") or [])
    if "included_streaming" in status:
        return "Streaming now"
    if status & {"rental", "pvod"}:
        return "Out to rent"
    if "in_cinema" in status:
        return "In cinemas now"
    if "upcoming" in status:
        return "Coming to cinemas"
    return "Not out yet"


def snapshot(user_id, cascades, film_watches, today_by_id) -> dict:
    """{"genres": [(genre, [window words])], "films": [{movie_id, title, windows, where}]} from the member's own
    standing settings: the active agent's per-genre alert switches and the films ticked by hand (an `auto`
    placement is the agent's, not the member's, so it is left out). Nothing is invented."""
    mine = [c for c in (cascades or []) if str(c.get("user_id")) == str(user_id)
            and c.get("active", True) and not c.get("deleted_at")]
    v2 = [c for c in mine if (c.get("criteria") or {}).get("v") == 2]
    genres: dict = {}
    for c in (v2 or mine):
        for genre, style in ((c.get("criteria") or {}).get("styles") or {}).items():
            al = (style or {}).get("al") or {}
            words = [label for key, label in AL_LABELS if al.get(key)]
            if words:
                have = genres.setdefault(str(genre), [])
                have.extend(w for w in words if w not in have)
    films = []
    for w in film_watches or []:
        if str(w.get("user_id")) != str(user_id):
            continue
        sources = w.get("sources") or {}
        keys = [k for k in (w.get("windows") or []) if sources.get(k) != "auto"]
        words = _window_words(keys)
        if not words:
            continue
        mid = str(w.get("movie_id"))
        movie = today_by_id.get(mid) or {}
        films.append({"movie_id": mid, "title": movie.get("title") or w.get("title") or f"Movie {mid}",
                      "windows": words, "where": where_now(movie)})
    films.sort(key=lambda f: (f["title"].lower(), f["movie_id"]))
    return {"genres": sorted(genres.items()), "films": films}


def knows_progress(store, user_id):
    """CAS-2111: (A, B) = the member's knows-you % at sign-up and now, as the app wrote them to
    user_prefs.view.knows = {d0, now}. None when the app has not written both (never guessed)."""
    fn = getattr(store, "fetch_user_prefs", None)
    try:
        row = (fn() or {}).get(str(user_id)) if callable(fn) else None
    except Exception:   # noqa: BLE001 - a bonus line must never cost the member their recap
        return None
    k = ((row or {}).get("view") or {}).get("knows")
    if not isinstance(k, dict):
        return None
    a, b = k.get("d0"), k.get("now")
    if isinstance(a, bool) or isinstance(b, bool) or not isinstance(a, (int, float)) or not isinstance(b, (int, float)):
        return None
    return int(a), int(b)


def prepare(store, user_id, cascades, today_by_id, now: _dt.datetime, write: bool = True):
    """Build everything the recap email needs for one member: (the recap dict for emailer.render_recap, the recap
    batch id). With write=False (dry run) nothing is written and the batch id is None. The recap batch is the
    member's own `recap` batch for the Sydney date - separate from the night's alert batch - and holds no rows."""
    snap = snapshot(user_id, cascades, store.fetch_film_watches() if callable(getattr(store, "fetch_film_watches", None))
                    else [], today_by_id)
    batch_id = None
    if write:
        batch = ensure_batch(store, user_id, sydney_date(now), "recap", RECAP_HEADLINE)
        batch_id = str(batch["id"]) if batch else None
    return {**snap, "knows": knows_progress(store, user_id), "batch_id": batch_id}, batch_id
