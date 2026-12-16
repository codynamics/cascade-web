"""CAS-1557: the nightly ticket step, against a fake Jira."""
import tempfile
import unittest
from pathlib import Path

from qa import nightly_tickets as nt


class FakeJira:
    def __init__(self, open_summaries=(), status="Ready for Dev"):
        self.open = {x: [(f"CAS-{100 + i}", status)] for i, x in enumerate(open_summaries)}
        self.created = []
        self.comments = []
        self.previous = []

    def open_issues(self):
        return dict(self.open)

    def comment(self, key, failure, run_url, commit):
        self.comments.append((key, failure.cases))

    def create(self, failure, run_url, commit, previous=None):
        self.created.append((failure.summary, run_url))
        self.previous.append(previous)
        return f"CAS-{9000 + len(self.created)}", True


F1 = nt.Failure("agents", "K1 build", "boom")
F2 = nt.Failure("journeys", "journey=full-run step=2", "missing push")


class TicketStep(unittest.TestCase):
    def test_one_ticket_per_new_failure(self):
        j = FakeJira()
        _, created = nt.raise_tickets([F1, F2], j, "http://run/1")
        self.assertEqual(len(created), 2)
        self.assertEqual([c[0] for c in j.created], [F1.summary, F2.summary])
        self.assertTrue(F1.summary.startswith("Nightly QA: agents"))

    def test_none_for_already_open(self):
        j = FakeJira([F1.summary])
        _, created = nt.raise_tickets([F1, F2], j)
        self.assertEqual(len(created), 1)
        self.assertEqual(j.created[0][0], F2.summary)
        self.assertEqual([c[0] for c in j.comments], ["CAS-100"])

    def test_duplicate_in_one_run_creates_once(self):
        j = FakeJira()
        nt.raise_tickets([F1, F1], j)
        self.assertEqual(len(j.created), 1)

    def test_none_when_secrets_missing(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "agents.log").write_text("FAIL K1 - boom\n")
            made = []
            out = nt.main(["--logs", d], env={}, jira_factory=lambda: made.append(1))
        self.assertEqual(out, 0)
        self.assertEqual(made, [])
        lines, created = nt.raise_tickets([F1], None)
        self.assertEqual(created, [])
        self.assertIn("skipped", lines[-1])

    def test_green_night_says_so_and_does_nothing(self):
        j = FakeJira()
        lines, created = nt.raise_tickets([], j)
        self.assertEqual(created, [])
        self.assertEqual(j.created, [])
        self.assertIn("passed", lines[0])


class FixShipped(unittest.TestCase):
    """CAS-2199: a failure back after its fix shipped is a new linked ticket, not a comment on the old one."""

    def test_on_staging_match_raises_new_linked_ticket(self):
        j = FakeJira([F1.summary], status="On Staging")
        _, created = nt.raise_tickets([F1], j, commit="abc", fix_check=lambda k, c: None)
        self.assertEqual(len(created), 1)
        self.assertEqual(j.previous, ["CAS-100"])
        self.assertEqual(j.comments, [])

    def test_later_status_also_raises(self):
        j = FakeJira([F1.summary], status="In PDN")
        _, created = nt.raise_tickets([F1], j, fix_check=lambda k, c: True)
        self.assertEqual(len(created), 1)

    def test_in_progress_statuses_only_comment(self):
        for st in ("Backlog", "Shaping", "Ready for Dev", "Developing", "QA Running"):
            j = FakeJira([F1.summary], status=st)
            _, created = nt.raise_tickets([F1], j, fix_check=lambda k, c: True)
            self.assertEqual((created, len(j.comments), j.created), ([], 1, []), st)

    def test_fix_not_in_tested_commit_comments(self):
        j = FakeJira([F1.summary], status="On Staging")
        _, created = nt.raise_tickets([F1], j, commit="abc", fix_check=lambda k, c: False)
        self.assertEqual((created, len(j.comments)), ([], 1))

    def test_fix_unknown_raises(self):
        j = FakeJira([F1.summary], status="On Staging")
        _, created = nt.raise_tickets([F1], j, commit="abc", fix_check=lambda k, c: None)
        self.assertEqual(len(created), 1)

    def test_second_night_comments_on_the_new_ticket(self):
        j = FakeJira([F1.summary], status="On Staging")
        _, created = nt.raise_tickets([F1], j, fix_check=lambda k, c: None)
        # next night: the Jira now lists the new Ready for Dev ticket ahead of the On Staging one
        j.open = {F1.summary: [(created[0], "Ready for Dev"), ("CAS-100", "On Staging")]}
        _, again = nt.raise_tickets([F1], j, fix_check=lambda k, c: None)
        self.assertEqual(again, [])
        self.assertEqual(len(j.created), 1)
        self.assertEqual(j.comments[-1][0], created[0])

    def test_fix_in_commit_uses_git(self):
        class R:
            def __init__(self, rc, out=""): self.returncode, self.stdout = rc, out
        def runner(rcs):
            it = iter(rcs)
            return lambda *a: next(it)
        self.assertTrue(nt.fix_in_commit("CAS-1", "h", runner([R(0, "deadbeef\n"), R(0)])))
        self.assertFalse(nt.fix_in_commit("CAS-1", "h", runner([R(0, "deadbeef\n"), R(1)])))
        self.assertIsNone(nt.fix_in_commit("CAS-1", "h", runner([R(0, "")])))
        self.assertIsNone(nt.fix_in_commit("CAS-1", "h", runner([R(0, "x"), R(128)])))
        self.assertIsNone(nt.fix_in_commit("CAS-1", "", runner([])))


JOURNEY_LOG = "\n".join([
    "PASS journey=age-rating step=1 (a) account=a",
    "FAIL journey=age-rating step=1 (a) account=b - missing push",
    "FAIL journey=age-rating step=1 (a) account=c - missing push",
    "FAIL journey=age-rating step=2 (b) account=d - extra email",
    "FAIL journey=full-run step=1 (x) account=a - boom",
]) + "\n"


class Grouping(unittest.TestCase):
    def test_accounts_fold_into_one_item_per_journey(self):
        items = nt.parse_log("journeys", JOURNEY_LOG)
        self.assertEqual(len(items), 4)
        grouped = nt.group_failures(items)
        self.assertEqual([g.name for g in grouped], ["journey=age-rating", "journey=full-run"])
        self.assertEqual(len(grouped[0].cases), 4 - 1)
        self.assertTrue(any("account=d" in c for c in grouped[0].cases))

    def test_collect_files_one_ticket_per_journey_and_loses_no_failure(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "journeys.log").write_text(JOURNEY_LOG)
            items = nt.collect(d, ["journeys"])
        self.assertEqual(len(items), 2)
        j = FakeJira()
        nt.raise_tickets(items, j)
        self.assertEqual(len(j.created), 2)
        cases = sum(len(i.cases) for i in items)
        self.assertEqual(cases, 4)

    def test_open_ticket_gets_a_comment_not_a_new_ticket(self):
        items = nt.collect_from_text("journeys", JOURNEY_LOG) if hasattr(nt, "collect_from_text") else             nt.group_failures(nt.parse_log("journeys", JOURNEY_LOG))
        j = FakeJira([items[0].summary])
        _, created = nt.raise_tickets(items, j)
        self.assertEqual(len(created), 1)
        self.assertEqual(j.comments[0][0], "CAS-100")
        self.assertEqual(len(j.comments[0][1]), 3)

    def test_distinct_failures_stay_distinct(self):
        g = nt.group_failures([nt.Failure("agents", "K1", "a"), nt.Failure("agents", "K2", "b")])
        self.assertEqual(len(g), 2)


class Parsing(unittest.TestCase):
    def test_line_and_playwright_failures(self):
        agents = nt.parse_log("agents", "PASS A1\nFAIL K1 - build broke\n  \nSETUP FAIL x: no db\n")
        self.assertEqual([f.name for f in agents], ["K1", "SETUP FAIL x: no db"])
        self.assertEqual(agents[0].error, "build broke")
        pw = nt.parse_log("e2e", "  1) [webkit] › tests/e2e/a.spec.mjs:3:1 › does a thing ───\n\n    Error: expect(received)\n")
        self.assertEqual(len(pw), 1)
        self.assertIn("does a thing", pw[0].name)
        self.assertTrue(pw[0].error.startswith("Error"))

    def test_failed_suite_without_parsed_items_still_listed(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "integrity.log").write_text("starting\ncrashed hard\n")
            items = nt.collect(d, ["integrity", "agents"])
        self.assertEqual({(i.suite, i.name) for i in items}, {("integrity", "suite failed"), ("agents", "suite failed")})


if __name__ == "__main__":
    unittest.main()
