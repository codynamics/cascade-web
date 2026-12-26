-- CAS-2346: TV shows account foundation. Additive only; safe to re-run.
--
-- Shows are stored as movie_id = 'tv:<tmdb id>' in user_films / film_watch / list_films / notifications (no key
-- change; old App Store builds ignore ids they cannot match). This adds the per-show progress table and the
-- shows_enabled flag (false until Lee says otherwise; staging is flipped on separately).
-- Needs block_bulk_delete() from 0003, so it applies after it.

create table if not exists public.show_progress (
  user_id    uuid not null references auth.users(id) on delete cascade,
  show_id    text not null check (show_id like 'tv:%'),
  state      text not null check (state in ('watching','up_to_date','finished','dropped')),
  season     int,
  updated_at timestamptz not null default now(),
  primary key (user_id, show_id)
);
alter table public.show_progress enable row level security;

drop policy if exists show_progress_owner on public.show_progress;
create policy show_progress_owner on public.show_progress
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop trigger if exists block_bulk_delete on public.show_progress;
create trigger block_bulk_delete after delete on public.show_progress
  referencing old table as old_rows
  for each statement execute function public.block_bulk_delete();

insert into public.app_config (key, value) values ('shows_enabled', 'false'::jsonb)
on conflict (key) do nothing;

insert into public.schema_migrations (version) values ('0023') on conflict do nothing;
