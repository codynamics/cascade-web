"""CAS-2303: qa_round rollover closes every open round and opens exactly one new one (idempotent)."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "ci"))
import qa_round  # noqa: E402


class FakeCursor:
    """Just enough of qa_rounds for the two statements rollover issues."""
    def __init__(self, rows):
        self.rows = rows
        self.out = []

    def execute(self, sql, params=None):
        if sql.startswith("update qa_rounds"):
            self.out = []
            for r in self.rows:
                if r["closed_at"] is None:
                    r["closed_at"] = "now"
                    self.out.append((r["id"],))
        elif sql.startswith("insert into qa_rounds"):
            new = {"id": max([r["id"] for r in self.rows] + [0]) + 1, "candidate": params[0], "closed_at": None}
            self.rows.append(new)
            self.out = [(new["id"],)]

    def fetchall(self):
        return self.out

    def fetchone(self):
        return self.out[0]


class Rollover(unittest.TestCase):
    def setUp(self):
        self.rows = [{"id": 2, "candidate": "v1.0.0 (released 26 Nov)", "closed_at": None}]
        self.cur = FakeCursor(self.rows)

    def open_rows(self):
        return [r for r in self.rows if r["closed_at"] is None]

    def test_closes_old_and_opens_one(self):
        closed, new_id = qa_round.rollover(self.cur, "v1.0.11", "2997995")
        self.assertEqual(closed, [2])
        open_ = self.open_rows()
        self.assertEqual(len(open_), 1)
        self.assertEqual(open_[0]["id"], new_id)
        self.assertEqual(open_[0]["candidate"], "after v1.0.11 · staging 2997995")

    def test_run_twice_still_one_open_round(self):
        qa_round.rollover(self.cur, "v1.0.11", "2997995")
        qa_round.rollover(self.cur, "v1.0.11", "2997995")
        self.assertEqual(len(self.open_rows()), 1)

    def test_closes_duplicate_open_rounds(self):
        self.rows.append({"id": 3, "candidate": "x", "closed_at": None})
        closed, _ = qa_round.rollover(self.cur, "v1.0.11", "abc1234")
        self.assertEqual(sorted(closed), [2, 3])
        self.assertEqual(len(self.open_rows()), 1)


if __name__ == "__main__":
    unittest.main()
