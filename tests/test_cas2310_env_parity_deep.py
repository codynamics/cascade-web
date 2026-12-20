import importlib.util, json, os, re, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("env_parity_deep", os.path.join(ROOT, "ci", "env_parity_deep.py"))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)


class Deep(unittest.TestCase):
    def test_whitespace_only_difference_passes(self):
        rows, det = d.compare_defs("functions", {"f()": "a  b\n c"}, {"f()": "a b c"}, {})
        self.assertEqual(rows[0][3], "PASS")
        self.assertFalse(det)

    def test_body_difference_fails_and_prints_both_sides(self):
        rows, det = d.compare_defs("functions", {"f()": "select 1"}, {"f()": "select 2"}, {})
        self.assertTrue(rows[0][3].startswith("FAIL"))
        self.assertIn("select 1", det[0])
        self.assertIn("select 2", det[0])

    def test_one_sided_function_fails(self):
        rows, _ = d.compare_defs("functions", {}, {"rls_auto_enable()": "x"}, {})
        self.assertIn("only on production", rows[0][3])

    def test_column_default_difference_fails(self):
        rows, det = d.compare_defs("columns", {"t.c": "timestamptz default=now()"}, {"t.c": "timestamptz default=<none>"}, {})
        self.assertTrue(rows[0][3].startswith("FAIL"))
        self.assertIn("default=now()", det[0])

    def test_allow_list_needs_reason_and_passes(self):
        rows, _ = d.compare_defs("extensions", {"x": "1"}, {"x": "2"}, {"extensions": {"x": "prod on Pro"}})
        self.assertTrue(rows[0][3].startswith("PASS (allowed: prod on Pro"))

    def test_shipped_allow_list_valid(self):
        d.load_allow()

    def test_header_difference_fails_per_header(self):
        rows = d.compare_headers({"content-security-policy": "x", "cache-control": "max-age=0"},
                                 {"cache-control": "max-age=600"}, {}, "/")
        v = {r[0]: r[3] for r in rows}
        self.assertTrue(v["/ content-security-policy"].startswith("FAIL"))
        self.assertTrue(v["/ cache-control"].startswith("FAIL"))

    def test_unlisted_auth_difference_fails(self):
        rows = d.compare_auth_unlisted({"a": 1, "site_url": "s"}, {"a": 2, "site_url": "p"},
                                       {"auth": {"site_url": "own url"}}, set(), re.compile("zzz"))
        v = {r[0]: r[3] for r in rows}
        self.assertTrue(v["auth a"].startswith("FAIL"))
        self.assertTrue(v["auth site_url"].startswith("PASS"))


if __name__ == "__main__":
    unittest.main()
