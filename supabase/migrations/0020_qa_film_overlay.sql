-- CAS-1912: public.qa_film_overlay - the STAGING human-test film timeline. One row per film the tester has moved:
-- its current status / dates / offers, plus `prev` (its state before the last move) so the monitor can build
-- yesterday's catalogue and the engine sees the move as a transition. The staging app (CASCADE_CONFIG.ENV = staging)
-- and `python -m qa.sim.advance_day` read it; `python -m qa.sim.film_timeline` writes it (service role).
-- Add-only and backward compatible: production gets an empty table nothing reads (the app never fetches it there).
--
-- Apply this in the Supabase dashboard SQL editor, AFTER 0019. Safe to re-run. NOT applied by the worker - Lee-gated.
create table if not exists public.qa_film_overlay (
  tmdb_id      bigint primary key,
  status       text[],
  cinema_date  date,
  release_date date,
  offers       jsonb,
  label        text,
  prev         jsonb,                       -- {status, cinema_date, release_date, offers} before the last move; null = the real catalogue
  updated_at   timestamptz not null default now()
);

alter table public.qa_film_overlay enable row level security;

drop policy if exists qa_film_overlay_select on public.qa_film_overlay;
create policy qa_film_overlay_select on public.qa_film_overlay
  for select to anon, authenticated using (true);

-- Writes are service-role only (it bypasses RLS): no insert / update / delete policy, and no grant.
revoke all on public.qa_film_overlay from anon, authenticated;
grant select on public.qa_film_overlay to anon, authenticated;

insert into public.schema_migrations (version) values ('0020') on conflict do nothing;
