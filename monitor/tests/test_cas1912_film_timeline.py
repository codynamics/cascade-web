"""CAS-1912: qa.sim.film_timeline - production refusal, --clear, day N -> N+1 yesterday/today pair, movies.json untouched."""
import copy
import datetime as dt
import hashlib
import json
import os
import tempfile
import unittest

from monitor.catalogue import load_catalogue_file
from monitor.transitions import compute_transitions
from qa.sim import film_timeline

STAGING = {"SUPABASE_DB_URL": "postgresql://x@db.stagingref.supabase.co/postgres", "SUPABASE_URL": "https://stagingref.supabase.co"}
PROD_DB = dict(STAGING, SUPABASE_DB_URL="postgresql://x@db.ypccfyatejejslzlfrbf.supabase.co/postgres")
PROD_URL = dict(STAGING, SUPABASE_URL="https://ypccfyatejejslzlfrbf.supabase.co")
FILM = 4242
TIMELINE = {"name": "t", "films": [{"tmdb_id": FILM, "label": "L", "steps": [
    {"name": "up", "day": 1, "status": ["upcoming"], "release_date": "2026-12-10", "offers": []},
    {"name": "cinema", "day": 3, "status": ["in_cinema"], "release_date": "2026-12-03", "offers": []}]}]}
MOVIES_JSON = film_timeline.MOVIES_JSON


class FakeDb:
    """Just enough of the overlay table: understands the timeline's insert/delete/select statements."""
    def __init__(self):
        self.rows, self.sql = {}, []

    def __call__(self, sql):
        self.sql.append(sql)
        if sql.startswith("delete from"):
            self.rows.clear()
        elif sql.startswith("select"):
            return json.dumps(list(self.rows.values()))
        elif sql.startswith("insert into"):
            raise AssertionError("use FakeDb.apply via capture")
        return ""


class RecordingDb(FakeDb):
    """Executes the insert by re-reading the values from the timeline module's own rendering (no SQL parser): the
    insert's literals are parsed back out, which also proves the statement carries what the row must hold."""
    def __call__(self, sql):
        if sql.startswith("insert into"):
            self.sql.append(sql)
            import re
            tid = int(re.search(r"values \((\d+),", sql).group(1))
            status = re.search(r"array\[(.*?)\]::text\[\]", sql).group(1)
            status = [s.strip("'") for s in status.split(",") if s]
            js = re.findall(r"\$j\$(.*?)\$j\$::jsonb", sql)
            offers = json.loads(js[0])
            prev = json.loads(js[1]) if len(js) > 1 else None
            cin_rel = re.search(r"::text\[\], (null|'[\d-]+'::date), (null|'[\d-]+'::date), \$j\$", sql)
            norm = lambda v: None if v == "null" else v.split("'")[1]
            self.rows[tid] = {"tmdb_id": tid, "status": status, "cinema_date": norm(cin_rel.group(1)),
                              "release_date": norm(cin_rel.group(2)), "offers": offers, "label": "L", "prev": prev}
            return ""
        return super().__call__(sql)


def real(tid, **kw):
    m = {"tmdb_id": tid, "title": "Film %d" % tid, "status": ["upcoming"], "cinema_date": "2026-12-20", "offers": [],
         "window_dates": {"upcoming": "2026-12-01"}}
    m.update(kw)
    return m


class FilmTimeline(unittest.TestCase):
    def test_production_refused_before_any_write(self):
        for env in (PROD_DB, PROD_URL, dict(STAGING, SUPABASE_DB_URL="")):
            db = RecordingDb()
            with self.assertRaises(SystemExit):
                film_timeline.main(["--clear"], env=env, run=db)
            with self.assertRaises(SystemExit):
                film_timeline.main(["--file", "qa/human/first-ten-days.json", "--day", "3"], env=env, run=db)
            self.assertEqual(db.sql, [])

    def test_clear_leaves_zero_rows(self):
        db = RecordingDb()
        film_timeline.apply_day(TIMELINE, 3, db)
        self.assertEqual(len(db.rows), 1)
        self.assertEqual(film_timeline.main(["--clear"], env=STAGING, run=db), 0)
        self.assertEqual(db.rows, {})
        self.assertEqual(film_timeline.read_rows(db), [])

    def test_day_n_then_n_plus_1_keeps_previous_state(self):
        db = RecordingDb()
        self.assertEqual(film_timeline.apply_day(TIMELINE, 0, db), [(FILM, "skipped")])
        film_timeline.apply_day(TIMELINE, 1, db)
        self.assertEqual(db.rows[FILM]["status"], ["upcoming"])
        self.assertNotIn("status", db.rows[FILM]["prev"])      # CAS-2022: prev holds only the day
        self.assertEqual(film_timeline.apply_day(TIMELINE, 2, db), [(FILM, "same")])     # same state: nothing written
        film_timeline.apply_day(TIMELINE, 3, db)
        row = db.rows[FILM]
        self.assertEqual(row["status"], ["in_cinema"])
        self.assertEqual(row["prev"]["status"], ["upcoming"])
        self.assertEqual(row["prev"]["release_date"], "2026-12-10")
        film_timeline.apply_day(TIMELINE, 3, db)                                         # a re-run keeps the transition
        self.assertEqual(db.rows[FILM]["prev"]["status"], ["upcoming"])

    def test_engine_sees_upcoming_to_in_cinema_as_hits_cinema(self):
        db = RecordingDb()
        film_timeline.apply_day(TIMELINE, 1, db)
        film_timeline.apply_day(TIMELINE, 3, db)
        rows = film_timeline.read_rows(db)
        base = [real(FILM), real(7)]
        today = film_timeline.overlay_movies(base, rows, "today")
        yesterday = film_timeline.overlay_movies(base, rows, "yesterday")
        self.assertEqual(yesterday[0]["status"], ["upcoming"])
        self.assertEqual(yesterday[0]["cinema_date"], "2026-12-10")
        self.assertEqual(today[0]["status"], ["in_cinema"])
        self.assertEqual(today[0]["window_dates"], {"in_cinema": "2026-12-03"})
        self.assertEqual(today[1], base[1])                                              # untouched film
        moments = [getattr(t, "moment", None) or (t.get("moment") if isinstance(t, dict) else None)
                   for t in compute_transitions(yesterday, today, dt.date(2026, 12, 3))]
        self.assertIn("hits_cinema", moments)
        self.assertEqual(base[0]["status"], ["upcoming"])                                # inputs not mutated

    def test_movies_json_byte_identical(self):
        if not os.path.exists(MOVIES_JSON):
            self.skipTest("no movies.json in this checkout")
        digest = lambda: hashlib.sha256(open(MOVIES_JSON, "rb").read()).hexdigest()
        before = digest()
        real_ids = [m["tmdb_id"] for m in load_catalogue_file(MOVIES_JSON)[:2]]
        tl = copy.deepcopy(TIMELINE)
        tl["films"] = [dict(TIMELINE["films"][0], tmdb_id=i) for i in real_ids]
        db = RecordingDb()
        film_timeline.apply_day(tl, 1, db)
        film_timeline.apply_day(tl, 3, db)
        with tempfile.TemporaryDirectory() as d:
            today, yesterday = film_timeline.overlay_catalogues(film_timeline.read_rows(db), tmpdir=d)
            t, y = load_catalogue_file(today), load_catalogue_file(yesterday)
            self.assertEqual(len(t), len(y))
            self.assertEqual([m["status"] for m in t if m["tmdb_id"] in real_ids], [["in_cinema"]] * len(real_ids))
            self.assertEqual([m["status"] for m in y if m["tmdb_id"] in real_ids], [["upcoming"]] * len(real_ids))
        self.assertEqual(digest(), before)

    def test_advance_day_applies_timeline_then_diffs_catalogues(self):
        from qa.sim import advance_day
        uid = "11111111-2222-3333-4444-555555555555"
        db, cmds, out = RecordingDb(), [], []
        env = dict(STAGING, RESEND_API_KEY="k")
        def query(sql):
            return db(sql) if "qa_film_overlay" in sql else uid
        real_ids = [m["tmdb_id"] for m in load_catalogue_file(MOVIES_JSON)[:1]]
        tl = {"films": [dict(TIMELINE["films"][0], tmdb_id=real_ids[0])]}
        for day in (1, 3):
            advance_day.advance(email="lee+c30@codynamics.com.au", day=day, env=env, query=query, write=db,
                                monitor=lambda c, e: cmds.append(c) or "", out=out.append, timeline=tl)
        find = [c for c in cmds if "find" in c][-1]
        self.assertIn("--today", find)
        self.assertIn("--yesterday", find)
        self.assertEqual([c for c in cmds if "push" in c][-1].count("--today"), 0)
        self.assertEqual(db.rows[real_ids[0]]["prev"]["status"], ["upcoming"])

    def test_cas2022_no_step_day_does_not_replay(self):
        db = RecordingDb()
        film_timeline.apply_day(TIMELINE, 1, db)
        film_timeline.apply_day(TIMELINE, 3, db)
        film_timeline.apply_day(TIMELINE, 3, db)                                         # same-day re-run keeps the move
        self.assertEqual(db.rows[FILM]["prev"]["status"], ["upcoming"])
        self.assertEqual(film_timeline.apply_day(TIMELINE, 4, db), [(FILM, "same")])     # day 4, no new step
        row = db.rows[FILM]
        self.assertEqual(row["prev"]["status"], ["in_cinema"])
        base = [real(FILM)]
        rows = film_timeline.read_rows(db)
        self.assertEqual(film_timeline.overlay_movies(base, rows, "yesterday"), film_timeline.overlay_movies(base, rows, "today"))

    def test_cas2022_advance_without_timeline_does_not_replay(self):
        db = RecordingDb()
        film_timeline.apply_day(TIMELINE, 1, db)
        film_timeline.apply_day(TIMELINE, 3, db)
        rows = film_timeline.read_rows(db)
        same = film_timeline.roll_forward(rows, 3)                                       # day 3 itself: move kept
        self.assertEqual(same[0]["prev"]["status"], ["upcoming"])
        rolled = film_timeline.roll_forward(rows, 4)                                     # day 4, no timeline
        base = [real(FILM)]
        self.assertEqual(film_timeline.overlay_movies(base, rolled, "yesterday"), film_timeline.overlay_movies(base, rolled, "today"))
        self.assertEqual(rows[0]["prev"]["status"], ["upcoming"])                        # input untouched
        moments = [getattr(t, "moment", None) for t in compute_transitions(
            film_timeline.overlay_movies(base, rolled, "yesterday"), film_timeline.overlay_movies(base, rolled, "today"), dt.date(2026, 12, 4))]
        self.assertNotIn("hits_cinema", moments)

    def test_timeline_validation(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "t.json")
            for bad in ({"films": []}, {"films": [{"tmdb_id": 0, "steps": []}]},
                        {"films": [{"tmdb_id": 5, "steps": [{"day": "x", "status": ["upcoming"]}]}]}):
                json.dump(bad, open(p, "w"))
                with self.assertRaises(SystemExit):
                    film_timeline.load_timeline(p)


if __name__ == "__main__":
    unittest.main()
