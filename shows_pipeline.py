"""CAS-2345 — the TV show catalogue, published beside (never inside) the film catalogue.

TMDB only. This module never touches Watchmode (no credit budget for shows on the free plan): the
public score is TMDB's own vote_average shrunk towards 60 by vote count. Show ids are `tv:<tmdb_id>`
(TMDB numbers films and shows separately — see CAS-1134), `media` is always "show", and a show's
status is never `in_cinema` / `opening_week`.

Output: `shows.json` pointer {file, hash, generated, count} + `catalogue/shows.<hash>.json`, plus
`state/show_coverage.json`. The film catalogue's files are not touched by anything here.

    python poc_pipeline.py --shows-only      # run just this step (needs TMDB_API_KEY)
"""
from __future__ import annotations

import datetime
import json
import os
import re
import time

import poc_pipeline as pp

HERE = os.path.dirname(os.path.abspath(__file__))
SHOWS_POINTER = os.path.join(HERE, "shows.json")
SHOW_COVERAGE_FILE = os.path.join(pp.STATE_DIR, "show_coverage.json")
TARGETS_FILE = os.path.join(HERE, "pipeline_targets.json")

SHOW_CATALOGUE_TARGET = int(os.getenv("SHOW_CATALOGUE_TARGET", "3000"))
SHOW_MAX_BYTES = 12 * 1024 * 1024       # published file must stay under this (CAS-2380: per-season offers added; Cloudflare limit is 25 MiB)
SEASON_BACKFILL_CAP = int(os.getenv("SEASON_BACKFILL_CAP", "400"))   # cached shows given season offers per run
SEASON_OFFERS_NAME = "season_offers_report.json"
COMMON_SERVICES = ("Netflix", "Amazon Prime Video", "Disney Plus", "HBO Max", "Stan", "BINGE", "Paramount Plus")
SEASON_STATS = {"calls": 0, "seconds": 0.0}   # CAS-2380: what the per-season calls added to the step
RECENT_DAYS = 120                        # airing within this window -> refreshed every run
STALE_DAYS = 14                          # everything else is re-fetched this often
CURRENT_PAGES = 5                        # on_the_air / airing_today pages (20 shows each)

# TMDB TV genre -> Cascade genre names, in order (first mapped = main genre). Genres not listed
# (Soap, Talk, News) are kept only in `tv_genres_raw`.
GENRE_MAP = {
    "Action & Adventure": ["Action", "Adventure"],
    "Sci-Fi & Fantasy": ["Science Fiction", "Fantasy"],
    "War & Politics": ["War"],
    "Animation": ["Animation"], "Comedy": ["Comedy"], "Crime": ["Crime"],
    "Documentary": ["Documentary"], "Drama": ["Drama"], "Family": ["Family"],
    "Mystery": ["Mystery"], "Western": ["Western"],
    "Kids": ["Kids"], "Reality": ["Reality"],
}

# US TV Parental Guidelines -> the AU scale the app filters on (film codes' US/GB maps cover the rest).
US_TV_RATING_MAP = {"TV-Y": "G", "TV-G": "G", "TV-Y7": "PG", "TV-PG": "PG", "TV-14": "M", "TV-MA": "MA 15+"}


def _get(url: str) -> dict:
    """Single HTTP seam for the show path — tests replace this; it is TMDB-only by construction."""
    return pp.get_json(url)


def _tmdb(path: str, **params) -> dict:
    q = "&".join(f"{k}={v}" for k, v in {"api_key": pp.TMDB_KEY, **params}.items())
    return _get(f"{pp.TMDB_BASE}{path}?{q}")


def map_genres(raw: list[str]) -> list[str]:
    """Cascade genre names for a TMDB TV genre-name list. Order preserved, de-duplicated."""
    out: list[str] = []
    for name in raw:
        for g in GENRE_MAP.get(name, []):
            if g not in out:
                out.append(g)
    return out


def show_score(vote_average, vote_count) -> int:
    """TMDB vote_average x10 shrunk towards 60 by vote count."""
    v = float(vote_average or 0)
    n = int(vote_count or 0)
    return round((v * 10 * n + 60 * 50) / (n + 50))


def _age_rating(content_ratings: dict) -> tuple[str | None, str | None]:
    by_country = {}
    for r in (content_ratings or {}).get("results", []):
        cert = (r.get("rating") or "").strip()
        if cert and r.get("iso_3166_1") not in by_country:
            by_country[r["iso_3166_1"]] = cert
    if by_country.get(pp.REGION):
        return pp.canon_age_rating(by_country[pp.REGION]), "AU"
    us = by_country.get("US")
    if us and (US_TV_RATING_MAP.get(us) or pp.US_AGE_RATING_MAP.get(us)):
        return US_TV_RATING_MAP.get(us) or pp.US_AGE_RATING_MAP[us], "US"
    gb = by_country.get("GB")
    if gb and pp.GB_AGE_RATING_MAP.get(gb):
        return pp.GB_AGE_RATING_MAP[gb], "GB"
    return None, None


def derive_status(rec: dict, today: datetime.date) -> list[str]:
    """Same vocabulary as films: upcoming / included_streaming / rental, or [] (Database only)."""
    latest = rec.get("latest_season_air_date") or rec.get("first_air_date")
    if latest and latest > today.isoformat():
        return ["upcoming"]
    types = {o["type"] for o in rec.get("offers", [])}
    if types & {"sub", "free"}:
        return ["included_streaming"]
    if types & {"rent", "buy"}:
        return ["rental"]
    return []


def build_show_record(detail: dict, prov: dict, today: datetime.date, fetched_at: str | None = None,
                      season_provs: dict | None = None) -> dict:
    """One TMDB /tv/{id} payload (+ AU watch providers) -> a published show record.
    CAS-2380: season_provs {season n: provider dict} puts that season's own `offers` on the season;
    the show-level offers and status are untouched by it."""
    seasons = [{"n": s["season_number"], "air_date": s.get("air_date"),
                "episode_count": s.get("episode_count"), "name": s.get("name")}
               for s in detail.get("seasons", []) if (s.get("season_number") or 0) > 0]
    seasons.sort(key=lambda s: s["n"])
    for s in seasons:
        if season_provs and s["n"] in season_provs:
            s["offers"] = pp.provider_offers(season_provs[s["n"]])
    dated = [s for s in seasons if s["air_date"]]
    raw = [g["name"] for g in detail.get("genres", [])]
    age, age_src = _age_rating(detail.get("content_ratings"))
    agg = detail.get("aggregate_credits") or {}
    cast = [c["name"] for c in sorted(agg.get("cast", []), key=lambda c: c.get("order", 999))][:4]
    videos = pp._build_videos((detail.get("videos") or {}).get("results", []))
    nxt = detail.get("next_episode_to_air") or {}
    rec = {
        "id": f"tv:{detail['id']}",
        "media": "show",
        "tmdb_id": detail["id"],
        "title": detail.get("name") or "",
        "year": (detail.get("first_air_date") or "----")[:4],
        "first_air_date": detail.get("first_air_date") or None,
        "last_air_date": detail.get("last_air_date") or None,
        "status_tmdb": detail.get("status"),
        "show_type": detail.get("type"),
        "number_of_seasons": detail.get("number_of_seasons"),
        "number_of_episodes": detail.get("number_of_episodes"),
        "seasons": seasons,
        "next_air_date": nxt.get("air_date") or None,
        "latest_season_air_date": dated[-1]["air_date"] if dated else None,
        "genres": map_genres(raw),
        "tv_genres_raw": raw,
        "age_rating": age,
        "age_rating_src": age_src,
        "creators": [c["name"] for c in detail.get("created_by", []) if c.get("name")],
        "cast": cast,
        "poster": detail.get("poster_path"),
        "synopsis": (detail.get("overview") or "").strip(),
        "trailers": [v["key"] for v in videos][:4],
        "videos": videos,
        "offers": pp.provider_offers(prov),
        "jw_link": prov.get("jw_link"),
        "popularity": detail.get("popularity") or None,
        "tmdb_vote_average": detail.get("vote_average"),
        "tmdb_vote_count": detail.get("vote_count"),
        "score": show_score(detail.get("vote_average"), detail.get("vote_count")),
        "score_src": "tmdb",
        "fetched_at": fetched_at or today.isoformat(),
    }
    rec["status"] = derive_status(rec, today)
    return rec


def _fetch_show(tmdb_id: int, today: datetime.date) -> dict:
    detail = _tmdb(f"/tv/{tmdb_id}", append_to_response="content_ratings,aggregate_credits,videos,external_ids")
    if pp.TMDB_PACING:
        time.sleep(pp.TMDB_PACING)
    pr = (_tmdb(f"/tv/{tmdb_id}/watch/providers").get("results") or {}).get(pp.REGION) or {}
    prov = _prov_from(pr)
    prov["jw_link"] = pr.get("link")
    rec = build_show_record(detail, prov, today)
    _attach_season_offers(rec, today)
    return rec


def _prov_from(pr: dict) -> dict:
    return {k: [p["provider_name"] for p in pr.get(k, [])] for k in ("flatrate", "rent", "buy", "ads", "free")}


def _aired_seasons(rec: dict, today: datetime.date) -> list[dict]:
    return [s for s in rec.get("seasons", []) if s.get("air_date") and s["air_date"] <= today.isoformat()]


def _attach_season_offers(rec: dict, today: datetime.date) -> None:
    """CAS-2380: each aired season of a show with 2+ aired seasons gets its own `offers` from TMDB
    /tv/{id}/season/{n}/watch/providers. A failed call leaves that season without `offers`; never raises."""
    aired = _aired_seasons(rec, today)
    if len(aired) < 2:
        return
    for s in aired:
        t0 = time.time()
        try:
            if pp.TMDB_PACING:
                time.sleep(pp.TMDB_PACING)
            pr = (_tmdb(f"/tv/{rec['tmdb_id']}/season/{s['n']}/watch/providers").get("results") or {}).get(pp.REGION) or {}
            s["offers"] = pp.provider_offers(_prov_from(pr))
        except Exception as e:
            print(f"[warn] show tv:{rec['tmdb_id']} season {s['n']} providers: {type(e).__name__}: {e}")
        SEASON_STATS["calls"] += 1
        SEASON_STATS["seconds"] += time.time() - t0


def _needs_season_offers(rec: dict, today: datetime.date) -> bool:
    aired = _aired_seasons(rec, today)
    return len(aired) >= 2 and any("offers" not in s for s in aired)


# --- discovery -------------------------------------------------------------------------------
def load_targets(path: str = TARGETS_FILE) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return json.load(f).get("target_shows", [])


def find_target_shows(targets: list[dict]) -> dict[int, str]:
    """{tmdb_id: name} for EVERY /search/tv result (all pages) whose name matches an entry's regex."""
    found: dict[int, str] = {}
    for t in targets:
        rx = re.compile(t["name_regex"])
        page, total = 1, 1
        while page <= total:
            data = _tmdb("/search/tv", query=t["query"].replace(" ", "+"), page=page)
            total = min(int(data.get("total_pages") or 1), 500)
            for r in data.get("results", []):
                if rx.search(r.get("name") or ""):
                    found[r["id"]] = r["name"]
            page += 1
    return found


def discover_show_ids(cap: int) -> list[int]:
    """Up to `cap` ids: AU-watchable by popularity, then currently-airing shows. TMDB only."""
    ids: list[int] = []
    seen: set[int] = set()

    def take(results):
        for r in results:
            if r["id"] not in seen and len(ids) < cap:
                seen.add(r["id"])
                ids.append(r["id"])

    page, max_pages = 1, min(500, max(1, -(-cap // 20)))
    while len(ids) < cap and page <= max_pages:
        data = _tmdb("/discover/tv", watch_region=pp.REGION,
                     with_watch_monetization_types="flatrate|free|ads|rent|buy",
                     sort_by="popularity.desc", page=page)
        if not data.get("results"):
            break
        take(data["results"])
        page += 1
    for path in ("/tv/on_the_air", "/tv/airing_today"):
        for p in range(1, CURRENT_PAGES + 1):
            data = _tmdb(path, page=p)
            if not data.get("results"):
                break
            take(data["results"])
    return ids


def _needs_refresh(rec: dict, today: datetime.date) -> bool:
    if "upcoming" in rec.get("status", []):
        return True
    last = rec.get("last_air_date")
    if last and last >= (today - datetime.timedelta(days=RECENT_DAYS)).isoformat():
        return True
    fetched = rec.get("fetched_at")
    return not fetched or fetched <= (today - datetime.timedelta(days=STALE_DAYS)).isoformat()


def _load_previous() -> dict[int, dict]:
    try:
        ptr = json.load(open(SHOWS_POINTER, encoding="utf-8"))
        recs = json.load(open(os.path.join(HERE, ptr["file"]), encoding="utf-8"))
        return {r["tmdb_id"]: r for r in recs if r.get("tmdb_id") is not None}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def build_show_catalogue(today: datetime.date, previous: dict[int, dict] | None = None,
                         targets: list[dict] | None = None, cap: int | None = None) -> tuple[list[dict], dict[int, str]]:
    """(records, target_found). Target shows are always included and never counted against the cap."""
    previous = previous if previous is not None else _load_previous()
    targets = targets if targets is not None else load_targets()
    cap = SHOW_CATALOGUE_TARGET if cap is None else cap
    target_found = find_target_shows(targets)
    ids = list(target_found) + [i for i in discover_show_ids(cap) if i not in target_found]
    records = []
    backfill = [0]
    for i in ids:
        prev = previous.get(i)
        if prev and not _needs_refresh(prev, today):
            prev = dict(prev)
            prev["status"] = derive_status(prev, today)     # date-dependent, so always re-derived
            if backfill[0] < SEASON_BACKFILL_CAP and _needs_season_offers(prev, today):
                prev["seasons"] = [dict(s) for s in prev["seasons"]]
                _attach_season_offers(prev, today)           # CAS-2380: gradual backfill of cached shows
                backfill[0] += 1
            records.append(prev)
            continue
        try:
            records.append(_fetch_show(i, today))
        except Exception as e:                               # one bad show never costs the run
            print(f"[warn] show tv:{i}: {type(e).__name__}: {e}")
            if prev:
                records.append(prev)
        if pp.TMDB_PACING:
            time.sleep(pp.TMDB_PACING)
    return records, target_found


# --- publish + report ------------------------------------------------------------------------
def write_show_catalogue(records: list[dict], generated: str, target_ids: set[int] | None = None) -> int:
    """Mirror of write_catalogue: hashed file in catalogue/, pointer at the site root. Keeps the
    previous pointer's file for open tabs, prunes older shows.* files. Held under SHOW_MAX_BYTES by
    dropping the least popular non-target shows. Returns the published count."""
    target_ids = target_ids or set()
    os.makedirs(pp.CATALOGUE_DIR, exist_ok=True)
    prev_name = None
    if os.path.exists(SHOWS_POINTER):
        try:
            prev_name = os.path.basename(json.load(open(SHOWS_POINTER, encoding="utf-8")).get("file") or "")
        except (ValueError, OSError, AttributeError):
            pass
    keep = sorted(records, key=lambda r: (r["tmdb_id"] in target_ids, r.get("popularity") or 0), reverse=True)
    while True:
        payload = json.dumps(sorted(keep, key=lambda r: r["tmdb_id"]), separators=(",", ":"),
                             ensure_ascii=False).encode("utf-8")
        if len(payload) <= SHOW_MAX_BYTES or not keep:
            break
        extra = sum(1 for r in keep if r["tmdb_id"] not in target_ids)   # targets sort first, extras are the tail
        if not extra:
            break
        del keep[-min(100, extra):]
    name = pp._write_hashed(pp.CATALOGUE_DIR, "shows", payload)
    with open(SHOWS_POINTER, "w", encoding="utf-8") as f:
        json.dump({"file": f"catalogue/{name}", "hash": name.split(".")[1], "generated": generated,
                   "count": len(keep)}, f, separators=(",", ":"))
        f.write("\n")
    for n in os.listdir(pp.CATALOGUE_DIR):
        if n.startswith("shows.") and n not in (name, prev_name):
            os.remove(os.path.join(pp.CATALOGUE_DIR, n))
    return len(keep)


def write_show_coverage(records: list[dict], target_found: dict[int, str], generated: str) -> dict:
    counts: dict[str, int] = {}
    for r in records:
        for s in (r.get("status") or ["none"]):
            counts[s] = counts.get(s, 0) + 1
    present = {r["tmdb_id"] for r in records}
    titles = sorted(n for i, n in target_found.items() if i in present)
    report = {"generated": generated, "total": len(records),
              "with_au_offer": sum(1 for r in records if r.get("offers")),
              "with_au_age_rating": sum(1 for r in records if r.get("age_rating_src") == "AU"),
              "status_counts": counts, "target_count": len(titles), "target_titles": titles}
    os.makedirs(pp.STATE_DIR, exist_ok=True)
    with open(SHOW_COVERAGE_FILE, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
        f.write("\n")
    return report


def _streaming_services(offers: list[dict]) -> set[str]:
    return {o["service"] for o in offers if o.get("type") in ("sub", "free", "ads")}


def build_season_offers_report(records: list[dict], today: datetime.date, generated: str) -> dict:
    """CAS-2380: how common it is for a show's seasons to sit on different streaming services."""
    multi = with_data = split = 0
    per = {svc: {"on_some_seasons_only": 0, "on_all_seasons": 0} for svc in COMMON_SERVICES}
    examples = []
    for r in sorted(records, key=lambda r: r.get("popularity") or 0, reverse=True):
        if len(_aired_seasons(r, today)) < 2:
            continue
        multi += 1
        have = [s for s in _aired_seasons(r, today) if s.get("offers")]
        if len(have) < 2:
            continue
        with_data += 1
        sets = {s["n"]: _streaming_services(s["offers"]) for s in have}
        union = set().union(*sets.values())
        for svc in COMMON_SERVICES:
            n = sum(svc in v for v in sets.values())
            if n == len(sets):
                per[svc]["on_all_seasons"] += 1
            elif n:
                per[svc]["on_some_seasons_only"] += 1
        if len({frozenset(v) for v in sets.values()}) > 1:
            split += 1
            if len(examples) < 25:
                examples.append({"title": r.get("title"), "seasons": {str(n): sorted(v) for n, v in sets.items()}})
    return {"generated": generated, "multi_season_shows": multi, "with_season_data": with_data,
            "split": split, "split_pct": round(100 * split / with_data, 1) if with_data else 0.0,
            "services": per, "examples": examples}


def write_season_offers_report(records: list[dict], today: datetime.date, generated: str) -> dict:
    rep = build_season_offers_report(records, today, generated)
    os.makedirs(pp.STATE_DIR, exist_ok=True)
    with open(os.path.join(pp.STATE_DIR, SEASON_OFFERS_NAME), "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=2, ensure_ascii=False)
        f.write("\n")
    return rep


def run_shows(today: datetime.date | None = None) -> int:
    """Whole show step. Never raises (a failure here must not fail or skip the film catalogue);
    returns 0 on success, 1 on failure."""
    today = today or datetime.date.today()
    if not pp.TMDB_KEY:
        print("[shows] TMDB_API_KEY not set — show step skipped")
        return 0
    try:
        records, target_found = build_show_catalogue(today)
        n = write_show_catalogue(records, today.isoformat(), set(target_found))
        rep = write_show_coverage(records, target_found, today.isoformat())
        sr = write_season_offers_report(records, today, today.isoformat())
        print(f"[shows] season offers: {sr['split']} of {sr['with_season_data']} shows with season data split seasons "
              f"across services ({sr['split_pct']}%), {sr['multi_season_shows']} multi-season shows; "
              f"{SEASON_STATS['calls']} season calls added {SEASON_STATS['seconds']:.0f}s to the shows step")
        try:
            import runstats
            runstats.set_value("shows", season_calls=SEASON_STATS["calls"], season_seconds=round(SEASON_STATS["seconds"]))
        except Exception:
            pass
        print(f"[shows] {n} shows published · {rep['target_count']} target titles · "
              f"{rep['with_au_offer']} with an AU offer")
        return 0
    except Exception as e:
        print(f"::warning::show catalogue step failed: {type(e).__name__}: {e}")
        return 1
