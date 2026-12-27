"""CAS-1756: the "Did you know?" tips in a new member's first days.

Day 3 (Sydney calendar days from sign-up): you can make a list of award winners and nominees.
Day 5: Cascade keeps analysing which streaming services carry the movies you most want to watch (Streaming Analysis).
(A "what you're missing" tip was dropped by Lee, 6 Dec 2026 - there is no day-7 tip.)

How: a short section at the foot of that day's 17:00 alert email; on a day with no alert email, its own small email
(same header and footer). Once per member, durably (email_lines_sent, written only AFTER a send landed). A tip is
skipped - and not moved to a later day - when the member already uses the feature: they already have an awards
list (a list whose awards filter is on), or have opened Streaming Analysis (usage event svc_analysis_opened).
A store that cannot say whether a tip was sent / the feature is used owes nobody the tip (never guesses).
"""
from __future__ import annotations

from .recap import _sydney_day

# day -> tip. `line` is the email_lines_sent key; `cmp` is the ?dl= link's campaign tag.
TIPS = {
    3: {"line": "dyk_awards", "cmp": "dyk_awards", "dl": "awards", "cta": "make_awards_list",
        "heading": "Did you know?",
        "text": "You can make a list of award winners and nominees. Cascade keeps it up to date, so the next "
                "one worth your evening is always on it.",
        "button": "Make an awards list"},
    5: {"line": "dyk_analysis", "cmp": "dyk_analysis", "dl": "analysis", "cta": "see_streaming_analysis",
        "heading": "Did you know?",
        "text": "Cascade keeps analysing which streaming services carry the films you most want to watch. "
                "Streaming Analysis shows what each service is worth to you.",
        "button": "See Streaming Analysis"},
}
ANALYSIS_EVENT = "svc_analysis_opened"
AWARD_VALUES = ("won", "nominated")


def has_awards_list(user_prefs_row) -> bool:
    """True when any of the member's lists has its awards filter on (winners or nominees)."""
    view = (user_prefs_row or {}).get("view")
    moods = view.get("moods") if isinstance(view, dict) else None
    return any(isinstance(m, dict) and m.get("awards") in AWARD_VALUES for m in (moods or []))


def _already_sent(store, user_id, line) -> bool:
    fn = getattr(store, "fetch_email_line_sent", None)
    if not callable(fn):
        return True
    try:
        return bool(fn(user_id, line))
    except Exception as err:   # noqa: BLE001
        print(f"[monitor] tip {line}: cannot tell whether {user_id} has had it: {err} - leaving it out.")
        return True


def _uses_feature(store, user_id, tip, user_prefs) -> bool:
    if tip["line"] == "dyk_awards":
        return has_awards_list((user_prefs or {}).get(str(user_id)))
    fn = getattr(store, "fetch_user_has_event", None)
    if not callable(fn):
        return True
    try:
        return bool(fn(user_id, ANALYSIS_EVENT))
    except Exception as err:   # noqa: BLE001
        print(f"[monitor] tip {tip['line']}: cannot tell whether {user_id} uses it: {err} - leaving it out.")
        return True


def tip_for(store, user_id, created_at, now, user_prefs=None):
    """The tip owed to this member in this run (a dict from TIPS) or None."""
    if not created_at:
        return None
    try:
        age = (_sydney_day(now) - _sydney_day(str(created_at))).days
    except ValueError:
        return None
    tip = TIPS.get(age)
    if not tip or _already_sent(store, user_id, tip["line"]) or _uses_feature(store, user_id, tip, user_prefs):
        return None
    return tip


def due_users(store, now, user_prefs=None) -> dict:
    """{user_id: tip} for every member owed a tip this run; an unreadable sign-up list owes nobody."""
    fn = getattr(store, "fetch_user_created_at", None)
    if not callable(fn):
        return {}
    try:
        created = fn() or {}
    except Exception as err:   # noqa: BLE001
        print(f"[monitor] could not work out who is due a tip: {err} - none this run.")
        return {}
    out = {}
    for uid, raw in sorted(created.items()):
        tip = tip_for(store, uid, raw, now, user_prefs)
        if tip:
            out[str(uid)] = tip
    return out


def record_sent(store, user_id, tip, stamp: str) -> None:
    """Only after the send landed. A failure is logged (the tip could then repeat once)."""
    try:
        store.mark_email_line_sent(user_id, tip["line"], stamp)
    except Exception as err:   # noqa: BLE001
        print(f"[monitor] could not record tip {tip['line']} for {user_id}: {err}")
