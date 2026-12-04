"""CAS-1923: no monitor test may leave state/user_held_ids.json changed, and every test module that
runs main() must redirect the held-ids file."""
import glob
import os
import re
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


class HeldIdsGuard(unittest.TestCase):
    def test_every_module_running_main_redirects_held_ids(self):
        bad = []
        for p in glob.glob(os.path.join(HERE, "test_*.py")):
            s = open(p, encoding="utf-8").read()
            runs_main = re.search(r"(?<![\w.])(monitor_main\.)?main\(\s*(argv|\[)", s) and (
                "from monitor.__main__ import main" in s or "monitor_main" in s)
            if runs_main and "_held_guard" not in s and "USER_HELD_IDS_FILE" not in s:
                bad.append(os.path.basename(p))
        self.assertEqual(bad, [], "these modules run main() against the real state/user_held_ids.json")


if __name__ == "__main__":
    unittest.main()
