-- CAS-2428: put the main nav at the bottom on STAGING only. Run once against the STAGING project (Lee step).
-- Deliberately NOT in supabase/migrations/: migrations reach production, which stays on the top nav ("top" or no row).
-- Flip back any time, no deploy:  update public.app_config set value = '"top"'::jsonb where key = 'nav_position';
insert into public.app_config (key, value) values ('nav_position', '"bottom"'::jsonb)
on conflict (key) do update set value = excluded.value;
