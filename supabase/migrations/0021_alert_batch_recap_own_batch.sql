-- CAS-2026: the day-7 recap is a batch of its own, beside the night's alert batch (it used to upgrade the alert
-- batch in place and swallow that night's real alerts). So one member may hold TWO batches for one Sydney date:
-- one alert batch (daily/catchup) and one recap. Replaces unique (user_id, sydney_date) with one unique index per
-- side. Safe to re-run. NOT applied by the worker - Lee-gated; apply BEFORE the release carrying CAS-2026 is
-- promoted (until then the monitor's recap batch insert fails on the old constraint and the recap is left out).
alter table public.alert_batches drop constraint if exists alert_batches_user_id_sydney_date_key;
create unique index if not exists alert_batches_alert_unique on public.alert_batches (user_id, sydney_date)
  where kind <> 'recap';
create unique index if not exists alert_batches_recap_unique on public.alert_batches (user_id, sydney_date)
  where kind = 'recap';

insert into public.schema_migrations (version) values ('0021') on conflict do nothing;
