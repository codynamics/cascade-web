-- CAS-1757: "code watch" - one row per sign-in / sign-up code the Supabase Auth Send Email hook
-- (edge function send-code-email) sends. The watchdog (edge function code-watchdog, every minute) pushes Lee when a
-- send fails or a code is not used within 3 minutes. Add-only and backward compatible: a new table, a new RPC, a cron job.
--
-- Apply this in the Supabase dashboard SQL editor, AFTER 0018. Safe to re-run. NOT applied by the worker - Lee-gated.
-- The cron job needs two Vault secrets (Dashboard > Project Settings > Vault): `project_url` (https://<ref>.supabase.co)
-- and `service_role_key`. Without pg_cron/pg_net, or without those secrets, the job is simply not scheduled / does nothing.
create table if not exists public.code_requests (
  id              uuid primary key default gen_random_uuid(),
  email           text not null,
  user_id         uuid,
  kind            text,                       -- the hook's email_action_type
  requested_at    timestamptz not null default now(),
  resend_id       text,
  send_error      text,
  delivery_status text,                       -- written by the Resend delivery feed (separate ticket)
  delivery_at     timestamptz,
  verified_at     timestamptz,
  alerted_at      timestamptz,
  alert_reason    text
);

create index if not exists code_requests_watch_idx on public.code_requests (alerted_at, verified_at, requested_at);
create index if not exists code_requests_resend_id_idx on public.code_requests (resend_id);

alter table public.code_requests enable row level security;

drop policy if exists code_requests_select_admin on public.code_requests;
create policy code_requests_select_admin on public.code_requests
  for select to authenticated
  using (exists (select 1 from public.analytics_admins a where a.user_id = auth.uid()));

revoke all on public.code_requests from anon, authenticated;
grant select on public.code_requests to authenticated;

-- The client calls this once verifyEmailCode succeeds: marks the caller's own latest unverified request (last 30 min).
create or replace function public.mark_code_verified()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text;
begin
  if auth.uid() is null then
    return;
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = auth.uid();
  if v_email is null then
    return;
  end if;
  update public.code_requests
     set verified_at = now()
   where id = (
     select c.id from public.code_requests c
      where lower(c.email) = v_email
        and c.verified_at is null
        and c.requested_at > now() - interval '30 minutes'
      order by c.requested_at desc
      limit 1
   );
end;
$$;

revoke all on function public.mark_code_verified() from public, anon;
grant execute on function public.mark_code_verified() to authenticated;

-- Schedule the watchdog every minute. Guarded so a stack without pg_cron / pg_net (e.g. the local integrity stack)
-- still applies this file cleanly. The service-role key and project URL come from Vault, never from this file.
do $cron$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net;
    create extension if not exists supabase_vault;
    perform cron.unschedule('code-watchdog') where exists (select 1 from cron.job where jobname = 'code-watchdog');
    perform cron.schedule(
      'code-watchdog', '* * * * *',
      $job$
      select net.http_post(
        url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/code-watchdog',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
        body    := '{}'::jsonb
      )
      where exists (select 1 from vault.decrypted_secrets where name = 'project_url')
        and exists (select 1 from vault.decrypted_secrets where name = 'service_role_key');
      $job$
    );
  else
    raise notice 'code-watchdog not scheduled: pg_cron / pg_net / supabase_vault not available here';
  end if;
exception when others then
  raise notice 'code-watchdog not scheduled: %', sqlerrm;
end
$cron$;

insert into public.schema_migrations (version) values ('0019') on conflict do nothing;
