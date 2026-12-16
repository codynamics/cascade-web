"""CAS-1588: the qa_report roll-up (case outcomes -> one result per area) and its never-red guarantee."""
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "ci"))
import qa_report  # noqa: E402

CASES = [
    {"id": "A-1", "how": "unit", "part": "A", "area": ["watch"], "refs": ["tests/js/a.test.mjs"]},
    {"id": "A-2", "how": "unit", "part": "A", "area": ["watch", "taste"], "refs": ["tests/lint/b.mjs"]},
    {"id": "A-3", "how": "unit", "part": "A", "area": ["taste"], "refs": ["tests/test_c.py"]},
    {"id": "A-4", "how": "lee-phone", "part": "C", "area": ["login"], "refs": []},
]
PROFILE = qa_report.PROFILES["qa"]


class Rollup(unittest.TestCase):
    def roll(self, **jobs):
        return {a: r for a, (r, _, _c) in qa_report.rollup(CASES, PROFILE, jobs).items()}

    def test_all_pass(self):
        self.assertEqual(self.roll(engine="success", lint="success", data="success"), {"watch": "Pass", "taste": "Pass"})

    def test_any_fail_fails_only_its_areas(self):
        self.assertEqual(self.roll(engine="success", lint="failure", data="success"), {"watch": "Fail", "taste": "Fail"})
        self.assertEqual(self.roll(engine="failure", lint="success", data="success"), {"watch": "Fail", "taste": "Pass"})

    def test_skipped_job_is_partial_or_not_run(self):
        self.assertEqual(self.roll(engine="success", lint="success", data="skipped"), {"watch": "Pass", "taste": "Partial"})
        self.assertEqual(self.roll(), {"watch": "Not run", "taste": "Not run"})

    def test_blocked_when_prerequisite_missing(self):
        r = qa_report.rollup(CASES, PROFILE, {}, blocked=True)
        self.assertEqual(r["watch"][0], "Blocked")

    def test_failing_case_ids_in_detail(self):
        r = qa_report.rollup(CASES, PROFILE, {"engine": "failure", "lint": "success", "data": "success"})
        self.assertEqual(r["watch"][1], "A-1")

    def test_manual_cases_are_not_bench(self):
        self.assertIsNone(qa_report.case_kind({"how": "planned", "part": "A"}))
        self.assertEqual(qa_report.case_kind(CASES[3]), "phone")
        self.assertNotIn("login", self.roll(engine="failure"))

    def test_real_cases_all_have_areas(self):
        cases = qa_report.load_cases()
        self.assertTrue(cases)
        self.assertEqual([c["id"] for c in cases if not c.get("area")], [])


class NeverRed(unittest.TestCase):
    def test_missing_secret_warns_and_exits_zero(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("QA_DATABASE_URL", None)
            self.assertEqual(qa_report.main(["--workflow", "qa", "--job", "engine=success"]), 0)

    def test_database_error_warns_and_exits_zero(self):
        # CAS-1780: write_rows is mocked so no psycopg is needed (the data job has none) and the real
        # "results NOT recorded" ::warning:: annotation is not emitted by a unit test.
        import io
        from contextlib import redirect_stdout
        with mock.patch.dict(os.environ, {"QA_DATABASE_URL": "postgresql://nobody@127.0.0.1:1/x"}),                 mock.patch.object(qa_report, "write_rows", side_effect=OSError("down")), redirect_stdout(io.StringIO()):
            self.assertEqual(qa_report.main(["--workflow", "qa", "--job", "engine=success"]), 0)

    def test_every_covered_area_gets_a_row(self):
        class A:
            workflow, env, point, source_job, blocked = "qa", None, None, "engine", False
        rows = qa_report.make_rows(A, {"engine": "success"}, qa_report.load_cases(), None, 1, "abc", "http://run")
        self.assertTrue(rows)
        self.assertTrue(all(r["kind"] == "bench" and r["point"] == 2 and r["run_url"] == "http://run" for r in rows))


if __name__ == "__main__":
    unittest.main()


class Cas1595Secrecy(unittest.TestCase):
    DSN = "postgresql://postgres.abc:p@ss#w:rd/x?y@aws-0-ap.pooler.supabase.com:5432/postgres"

    def test_parse_reserved_password(self):
        kw = qa_report.parse_dsn(self.DSN)
        self.assertEqual(kw["password"], "p@ss#w:rd/x?y")
        self.assertEqual(kw["user"], "postgres.abc")
        self.assertEqual(kw["host"], "aws-0-ap.pooler.supabase.com")
        self.assertEqual(kw["port"], 5432)
        self.assertEqual(kw["dbname"], "postgres")

    def test_parse_encoded_password(self):
        kw = qa_report.parse_dsn("postgresql://u:p%40s%23w@h.example:6543/db")
        self.assertEqual((kw["password"], kw["host"], kw["dbname"]), ("p@s#w", "h.example", "db"))

    def test_failure_prints_no_secret_and_stays_green(self):
        import io
        from contextlib import redirect_stdout
        boom = RuntimeError("failed to resolve host 'ss#w:rd' p@ss#w")
        buf = io.StringIO()
        with mock.patch.dict(os.environ, {"QA_DATABASE_URL": self.DSN}), \
                mock.patch.object(qa_report, "write_rows", side_effect=boom), redirect_stdout(buf):
            rc = qa_report.main(["--workflow", "qa", "--job", "engine=success"])
        out = buf.getvalue()
        self.assertEqual(rc, 0)
        self.assertIn("::warning::qa_report: results NOT recorded (RuntimeError)", out)
        for secret in ("ss#w", "p@ss", "supabase", "postgres.abc"):
            self.assertNotIn(secret, out)


class Cas1783Stage(unittest.TestCase):
    """CAS-1783: the not-recorded annotation names the write stage that failed (a label, never a value)."""
    def test_warning_names_stage(self):
        import io
        from contextlib import redirect_stdout
        e = ValueError("invalid input syntax 'secret-value'")
        e.qa_stage = "sync qa_areas/qa_cases"
        buf = io.StringIO()
        with redirect_stdout(buf):
            qa_report.warn_not_recorded(e)
        out = buf.getvalue()
        self.assertIn("::warning::qa_report: results NOT recorded (ValueError). Check the QA_DATABASE_URL secret. at sync qa_areas/qa_cases", out)
        self.assertNotIn("secret-value", out)


class Cas1780IntColumns(unittest.TestCase):
    """CAS-1780: every value bound to an integer column is an int or None, whatever the run supplies."""
    def test_values_for_integer_columns_are_int_or_none(self):
        row = {c: "x" for c in qa_report.COLS}
        for bad in ("", None, "abc", "d5cd556", "46315621544x", " 4322 ", 4322, True):
            for c in qa_report.INT_COLS:
                row[c] = bad
            vals = dict(zip(qa_report.COLS, qa_report.row_values(row, qa_report.COLS)))
            for c in qa_report.INT_COLS:
                self.assertTrue(vals[c] is None or type(vals[c]) is int, (c, bad, vals[c]))
        self.assertEqual(qa_report.as_int(" 4322 "), 4322)
        self.assertIsNone(qa_report.as_int(""))

    def test_real_run_rows_with_empty_build(self):
        class A:
            workflow, env, point, source_job, blocked = "qa", None, None, "x", False
        cases = qa_report.load_cases()
        rows = qa_report.make_rows(A, {"engine": "success"}, cases, None, "", "abc", "http://r")
        crows = qa_report.make_case_rows(A, {"engine": "success"}, cases, None, "abc", "http://r")
        for r, cols in [(r, qa_report.COLS) for r in rows] + [(r, qa_report.CASE_COLS) for r in crows]:
            for c, v in zip(cols, qa_report.row_values(r, cols)):
                if c in qa_report.INT_COLS:
                    self.assertTrue(v is None or type(v) is int, (c, v))


class Cas1737PerTest(unittest.TestCase):
    """CAS-1737: a nightly job that failed somewhere must only fail the cases whose own tests failed."""
    PROFILE = qa_report.PROFILES["nightly-qa"]
    CASES = [
        {"id": "B-1", "how": "browser", "part": "B", "area": ["watch"], "refs": ["tests/e2e/a.spec.mjs"]},
        {"id": "B-2", "how": "browser", "part": "B", "area": ["watch"], "refs": ["tests/e2e/b.spec.mjs"]},
    ]

    def test_one_failing_test_fails_only_its_cases(self):
        tests = [("tests/e2e/a.spec.mjs", "opens", "fail"), ("tests/e2e/b.spec.mjs", "closes", "pass")]
        got = {c["id"]: (st, d) for c, st, d in
               qa_report.case_results(self.CASES, self.PROFILE, {"e2e": "failure"}, tests)}
        self.assertEqual(got["B-1"][0], "fail")
        self.assertIn("opens", got["B-1"][1])
        self.assertEqual(got["B-2"][0], "pass")

    def test_missing_report_falls_back_to_job_level_with_reason(self):
        missing = []
        tests = qa_report.load_reports(["does/not/exist.json"], missing)
        self.assertEqual((tests, missing), ([], ["does/not/exist.json"]))
        got = qa_report.case_results(self.CASES, self.PROFILE, {"e2e": "failure"}, tests, "no report file: does/not/exist.json")
        for _, st, detail in got:
            self.assertEqual(st, "fail")
            self.assertTrue(detail.startswith("job-level (no report file: does/not/exist.json; job e2e=failure"), detail)


class Cas2184FourClocks(unittest.TestCase):
    """CAS-2184: the engine suite reports once per clock copy; a test failing under one clock fails once, never x4."""
    CASES = [{"id": "E-1", "how": "unit", "part": "A", "area": ["watch"], "refs": ["tests/js/a.test.mjs"]}]

    def run_clocks(self, states):
        tests = [("tests/js/a.test.mjs", "moves", st) for st in states]
        return qa_report.case_results(self.CASES, PROFILE, {"engine": "failure"}, tests)

    def test_one_clock_failing_is_one_fail(self):
        got = self.run_clocks(["pass", "fail", "pass", "pass"])
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0][1], "fail")
        self.assertEqual(got[0][2], "failed: moves")

    def test_all_clocks_passing_counts_the_test_once(self):
        got = self.run_clocks(["pass"] * 4)
        self.assertEqual((got[0][1], got[0][2]), ("pass", "1 tests"))

    def test_failing_under_two_clocks_is_named_once(self):
        self.assertEqual(self.run_clocks(["fail", "pass", "fail", "pass"])[0][2], "failed: moves")


class Cas1905SimulateLogs(unittest.TestCase):
    """CAS-1905: journey / firstdays / agent logs map to their case ids; job-level names the job."""
    PROFILE = qa_report.PROFILES["nightly-qa"]
    CASES = [
        {"id": "J-1", "how": "journey", "part": "B", "area": ["alerts-inapp"], "refs": ["qa/journeys/a.json", "qa/journeys/b.json"]},
        {"id": "J-2", "how": "journey", "part": "B", "area": ["alerts-inapp"], "refs": ["qa/journeys/c.json"]},
        {"id": "F-1", "how": "firstdays", "part": "B", "area": ["firstdays"], "refs": ["qa/firstdays/a.json", "qa/firstdays/b.json"]},
        {"id": "T-1", "how": "agent-suite", "part": "B", "area": ["taste"], "refs": ["tests/js/run-agent-suite.mjs"]},
    ]

    def write(self, name, text):
        import tempfile
        d = tempfile.mkdtemp()
        p = os.path.join(d, name)
        with open(p, "w", encoding="utf-8") as fh:
            fh.write(text)
        return p

    def test_logs_map_to_case_ids(self):
        j = self.write("journeys.log", "PASS journey=a step=1 (x) account=a\nFAIL journey=b step=2 (y) account=b - boom\n"
                       "PASS journey=c step=1 (x) account=a\njourney=c finished rc=0 in 3s\n")
        f = self.write("firstdays.log", "PASS firstdays account=a day=1 x\nPASS firstdays account=b day=2 x\nfirstdays: all PASS\n")
        t = self.write("agents-report.txt", "PASS check one\nSKIP check two\nFAIL check three\nTOTAL 3 PASS 1 FAIL 1\n")
        tests = qa_report.load_logs([j, f, t])
        got = {c["id"]: (st, d) for c, st, d in
               qa_report.case_results(self.CASES, self.PROFILE, {"simulate": "failure", "agents": "failure"}, tests)}
        self.assertEqual(got["J-1"][0], "fail")
        self.assertIn("journey=b", got["J-1"][1])
        self.assertEqual(got["J-2"][0], "pass")
        self.assertEqual(got["F-1"][0], "pass")
        self.assertEqual(got["T-1"][0], "fail")

    def test_missing_log_is_job_level_naming_the_job(self):
        missing = []
        tests = qa_report.load_logs(["no/such/journeys.log"], missing)
        got = qa_report.case_results(self.CASES, self.PROFILE, {"simulate": "cancelled"}, tests, "no report file: " + missing[0])
        detail = [d for c, st, d in got if c["id"] == "J-1"][0]
        self.assertIn("job simulate=cancelled", detail)


class Cas1864ArrayColumns(unittest.TestCase):
    """CAS-1864: qa_areas.applies is jsonb (JSON text), qa_cases.area_ids is text[] (a list of str)."""

    def test_applies_is_json_text_and_area_ids_is_a_str_list(self):
        calls = []
        cur = mock.Mock()
        cur.execute.side_effect = lambda sql, params=None: calls.append((sql, params))
        qa_report.sync_inventory(cur, [{"id": "X-1", "title": "t", "area": ["a", "b"], "how": "browser"}],
                                 [{"id": "a", "name": "A", "group": "g", "applies": ["bench", "real"]}], prune=False)
        area_sql, area_params = calls[0]
        self.assertIn("%s::jsonb", area_sql)
        self.assertEqual(area_params[4], '["bench", "real"]')
        self.assertIsInstance(area_params[4], str)
        case_params = calls[1][1]
        self.assertEqual(case_params[2], ["a", "b"])
        self.assertTrue(all(type(v) is str for v in case_params[2]))


class Cas1906RunCommit(unittest.TestCase):
    """CAS-1906: commit and build come from the run's checkout (QA_TESTED_COMMIT + its version.json), never a branch lookup."""

    def test_commit_from_run_build_from_its_checkout(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "version.json"), "w", encoding="utf-8") as fh:
                json.dump({"build": 4410, "commit": "stamped0"}, fh)
            with mock.patch.dict(os.environ, {"QA_TESTED_COMMIT": "9b56c68"}):
                self.assertEqual(qa_report.build_info(d), (4410, "9b56c68"))
            with mock.patch.dict(os.environ, {}):
                os.environ.pop("QA_TESTED_COMMIT", None)
                self.assertEqual(qa_report.build_info(d), (4410, "stamped0"))

    def test_deployed_smoke_recorder_stamps_run_sha_even_when_commit_step_skipped(self):
        """CAS-2092: the 'work out the commit' step is skipped when the browser install fails; the recorder must still stamp the run's sha."""
        with open(os.path.join(ROOT, ".github", "workflows", "deployed-smoke.yml"), encoding="utf-8") as fh:
            wf = fh.read()
        rec = wf[wf.index("name: Record results in cascade-qa"):]
        rec = rec[:rec.index("\n      - name:", 10)]
        self.assertIn("QA_TESTED_COMMIT: ${{ inputs.sha || github.sha }}", rec)
        # the skipped step only writes EXPECTED_COMMIT; the recorder must not depend on it
        self.assertNotIn("EXPECTED_COMMIT", rec)

    def test_workflow_report_job_checks_out_the_pinned_sha(self):
        with open(os.path.join(ROOT, ".github", "workflows", "nightly-qa.yml"), encoding="utf-8") as fh:
            wf = fh.read()
        report = wf[wf.index("\n  report:"):]
        self.assertIn("needs.guard.outputs.sha", report)
        self.assertIn("sha: ${{ steps.sha.outputs.sha }}", wf)


class Cas2043UnmappedSpec(unittest.TestCase):
    """CAS-2043: a failing spec no case refs is recorded against its job, never against an unrelated case."""
    CASES = [{"id": "FIRSTRUN-006", "how": "sql", "part": "A", "area": ["login", "signup"],
              "refs": ["tests/e2e-integrity/account-integrity.spec.mjs"]}]
    TESTS = [("tests/e2e/settled-watch-list.spec.mjs", "AC2 no-op reconcile", "fail")]

    class A:
        workflow, env, point, source_job, blocked = "qa", None, None, "qa-report", False

    def rows(self):
        return qa_report.make_case_rows(self.A, {"integrity": "failure", "data": "success"}, self.CASES, 1, "abc1234", None,
                                        self.TESTS, "this case has no spec ref in this run's reports")

    def test_no_unrelated_case_marked_fail(self):
        by = {r["case_id"]: r for r in self.rows()}
        self.assertNotEqual(by["FIRSTRUN-006"]["result"], "Fail")
        self.assertIn("settled-watch-list.spec.mjs", by["FIRSTRUN-006"]["detail"])

    def test_job_row_still_fails_and_names_spec(self):
        by = {r["case_id"]: r for r in self.rows()}
        self.assertEqual(by["JOB-integrity"]["result"], "Fail")
        self.assertIn("settled-watch-list.spec.mjs", by["JOB-integrity"]["detail"])

    def test_mapped_failure_still_fails_its_case(self):
        tests = [("tests/e2e-integrity/account-integrity.spec.mjs", "x", "fail")]
        rows = qa_report.make_case_rows(self.A, {"integrity": "failure"}, self.CASES, 1, "abc1234", None, tests)
        self.assertEqual({r["case_id"]: r["result"] for r in rows}, {"FIRSTRUN-006": "Fail"})

    def test_commit_is_short_run_sha(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "version.json"), "w", encoding="utf-8") as fh:
                json.dump({"build": 1, "commit": "prev000"}, fh)
            with mock.patch.dict(os.environ, {"QA_TESTED_COMMIT": "d59b35c1234567890"}):
                self.assertEqual(qa_report.build_info(d), (1, "d59b35c"))


class Cas2224EngineFileNames(unittest.TestCase):
    """CAS-2224: the engine report names each test's file, so one failing file fails only the cases that ref it."""
    CASES = [
        {"id": "E-1", "how": "unit", "part": "A", "area": ["watch"], "refs": ["tests/js/a.test.mjs"]},
        {"id": "E-2", "how": "unit", "part": "A", "area": ["watch"], "refs": ["tests/js/b.test.mjs"]},
    ]

    def run_reporter(self, files):
        """Run the real reporter over throwaway test files; -> parsed [(file, title, state)] (paths made relative to ROOT)."""
        import subprocess
        import tempfile
        with tempfile.TemporaryDirectory(dir=ROOT) as d:
            paths = []
            for name, body in files.items():
                p = os.path.join(d, name)
                with open(p, "w", encoding="utf-8") as fh:
                    fh.write("import test from 'node:test';\nimport assert from 'node:assert';\n" + body)
                paths.append(p)
            out = os.path.join(d, "r.xml")
            subprocess.run(["node", "--test", "--test-reporter=./tests/js/reporters/junit-file.mjs",
                            f"--test-reporter-destination={out}"] + paths, cwd=ROOT, capture_output=True)
            tests = qa_report.parse_report(out)
        return [(os.path.basename(f), t, st) for f, t, st in tests]

    def test_reporter_writes_the_file_of_every_test(self):
        got = self.run_reporter({"x.test.mjs": "test('ok', () => {});\ntest('bad', () => assert.fail('no'));\n"})
        self.assertEqual(sorted((f, t, st) for f, t, st in got), [("x.test.mjs", "bad", "fail"), ("x.test.mjs", "ok", "pass")])

    def test_one_failing_file_fails_only_its_cases(self):
        tests = [("tests/js/a.test.mjs", "moves", "fail"), ("tests/js/b.test.mjs", "stays", "pass")]
        got = {c["id"]: st for c, st, _d in qa_report.case_results(self.CASES, PROFILE, {"engine": "failure"}, tests)}
        self.assertEqual(got, {"E-1": "fail", "E-2": "pass"})

    def test_unmapped_failing_file_is_named_in_job_engine(self):
        args = mock.Mock(workflow="qa", env=None, point=None, blocked=False)
        tests = [("tests/js/a.test.mjs", "moves", "pass"), ("tests/js/zzz.test.mjs", "boom", "fail")]
        rows = qa_report.make_case_rows(args, {"engine": "failure"}, self.CASES, "b", "c", "u", tests)
        job = [r for r in rows if r["case_id"] == "JOB-engine"]
        self.assertEqual(len(job), 1)
        self.assertEqual(job[0]["result"], "Fail")
        self.assertIn("tests/js/zzz.test.mjs", job[0]["detail"])

    def test_report_without_file_names_never_passes_a_failed_job(self):
        tests = [("test", "moves", "fail"), ("test", "stays", "pass")]  # the old built-in shape: classname only
        for _c, st, _d in qa_report.case_results(self.CASES, PROFILE, {"engine": "failure"}, tests):
            self.assertNotEqual(st, "pass")
        for _c, st, _d in qa_report.case_results(self.CASES, PROFILE, {"engine": "failure"}, []):
            self.assertNotEqual(st, "pass")


class Cas2232MissingShard(unittest.TestCase):
    """CAS-2232: a report that should exist and does not never leaves its cases recorded as Pass."""
    CASES = [
        {"id": "B-1", "how": "browser", "part": "A", "area": ["watch"], "refs": ["tests/e2e/a.spec.mjs"]},
        {"id": "B-2", "how": "browser", "part": "A", "area": ["taste"], "refs": ["tests/e2e/b.spec.mjs"]},
        {"id": "U-1", "how": "unit", "part": "A", "area": ["watch"], "refs": ["tests/js/a.test.mjs"]},
    ]
    PROF = qa_report.PROFILES["nightly-qa"]
    EXPECT = qa_report.parse_expect(["e2e:tests/e2e/=e2e-1.json,e2e-2.json"])

    def run_cases(self, tests, readable, outcomes=None):
        outcomes = outcomes or {"e2e": "failure"}
        gaps = qa_report.report_gaps(self.EXPECT, readable, outcomes)
        got = {c["id"]: (st, d) for c, st, d in qa_report.case_results(self.CASES, self.PROF, outcomes, tests, gaps=gaps)}
        return gaps, got

    def test_all_shards_present_is_unchanged(self):
        tests = [("tests/e2e/a.spec.mjs", "x", "pass"), ("tests/e2e/b.spec.mjs", "y", "pass")]
        gaps, got = self.run_cases(tests, ["e2e-1.json", "e2e-2.json"], {"e2e": "success"})
        self.assertEqual(gaps, [])
        self.assertEqual({k: v[0] for k, v in got.items()}, {"B-1": "pass", "B-2": "pass"})

    def test_one_shard_missing_is_never_pass(self):
        tests = [("tests/e2e/a.spec.mjs", "x", "pass"), ("tests/e2e/b.spec.mjs", "y", "pass")]
        gaps, got = self.run_cases(tests, ["e2e-1.json"])
        self.assertEqual(gaps[0][2], ["e2e-2.json"])
        for cid in ("B-1", "B-2"):
            self.assertEqual(got[cid][0], "notrun")
            self.assertIn("e2e-2.json", got[cid][1])

    def test_missing_shard_plus_failing_test_fails(self):
        tests = [("tests/e2e/a.spec.mjs", "x", "fail"), ("tests/e2e/b.spec.mjs", "y", "pass")]
        _gaps, got = self.run_cases(tests, ["e2e-1.json"])
        self.assertEqual(got["B-1"][0], "fail")
        self.assertEqual(got["B-2"][0], "notrun")

    def test_job_row_fails_and_names_the_missing_shard(self):
        args = mock.Mock(workflow="nightly-qa", env=None, point=None, blocked=False)
        gaps = qa_report.report_gaps(self.EXPECT, ["e2e-1.json"], {"e2e": "failure"})
        rows = qa_report.make_case_rows(args, {"e2e": "failure"}, self.CASES, "b", "c", "u", [], "", gaps)
        job = [r for r in rows if r["case_id"] == "JOB-e2e"]
        self.assertEqual([r["result"] for r in job], ["Fail"])
        self.assertIn("e2e-2.json", job[0]["detail"])

    def test_unrelated_cases_and_skipped_jobs_are_untouched(self):
        gaps, got = self.run_cases([], ["e2e-1.json"], {"e2e": "skipped"})
        self.assertEqual(gaps, [])
        self.assertEqual(qa_report.case_gaps(self.CASES[2], qa_report.report_gaps(self.EXPECT, [], {"e2e": "failure"})), [])

    def test_workflows_pass_the_expected_shards(self):
        for wf in ("qa.yml", "nightly-qa.yml"):
            with open(os.path.join(ROOT, ".github", "workflows", wf), encoding="utf-8") as fh:
                text = fh.read()
            self.assertIn("e2e-1.json,e2e-2.json,e2e-3.json,e2e-4.json,e2e-5.json,e2e-6.json", text)
