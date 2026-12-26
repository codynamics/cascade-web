"""CAS-2346 - migrations/0023_shows_foundation.sql and supabase/schema.sql must both carry show_progress
(tv: ids only, owner-only RLS, bulk-delete guard) and the shows_enabled flag, and 0023 records itself in the
ledger. Parses the SQL text, the same convention as test_cas1102_delete_guard_migration.py (no database here)."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = ROOT / "supabase" / "schema.sql"
MIG = ROOT / "supabase" / "migrations" / "0023_shows_foundation.sql"


class ShowsFoundation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sources = {"schema.sql": SCHEMA.read_text(encoding="utf-8"),
                       "0023": MIG.read_text(encoding="utf-8")}

    def test_table_shape_and_check_constraints(self):
        for name, src in self.sources.items():
            with self.subTest(file=name):
                m = re.search(r"create table if not exists public\.show_progress \((.*?)\n\);", src, re.S)
                self.assertIsNotNone(m)
                body = m.group(1)
                self.assertIn("show_id    text not null check (show_id like 'tv:%')", body)  # rejects '123'
                self.assertIn("check (state in ('watching','up_to_date','finished','dropped'))", body)
                self.assertIn("references auth.users(id) on delete cascade", body)
                self.assertIn("primary key (user_id, show_id)", body)

    def test_rls_owner_policy_and_bulk_delete_guard(self):
        for name, src in self.sources.items():
            with self.subTest(file=name):
                self.assertIn("alter table public.show_progress enable row level security;", src)
                self.assertIn("for all using (auth.uid() = user_id) with check (auth.uid() = user_id);", src)
                self.assertRegex(src, r"create trigger block_bulk_delete after delete on public\.show_progress")

    def test_flag_seeded_false_and_idempotent(self):
        for name, src in self.sources.items():
            with self.subTest(file=name):
                self.assertIn("('shows_enabled', 'false'::jsonb)", src)
                self.assertIn("on conflict (key) do nothing;", src)

    def test_migration_records_itself_and_is_additive(self):
        src = self.sources["0023"]
        self.assertIn("insert into public.schema_migrations (version) values ('0023') on conflict do nothing;", src)
        self.assertNotRegex(src, r"(?i)\bdrop table\b|\balter table public\.(user_films|film_watch|list_films)\b")

    def test_show_id_check_semantics(self):
        # 'like tv:%' accepts tv:123 and rejects a bare film id
        pat = re.compile(r"^tv:.*$", re.S)
        self.assertTrue(pat.match("tv:123"))
        self.assertFalse(pat.match("123"))


if __name__ == "__main__":
    unittest.main()
