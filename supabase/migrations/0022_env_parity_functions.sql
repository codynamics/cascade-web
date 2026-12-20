-- CAS-2311: bring staging's database functions and the admin_member_emails view into parity with production
-- (split from CAS-2310; findings from the env-parity job of nightly run 50675064456).
--
-- Source of truth is the repo (supabase/schema.sql, with 0002/0007 for the older history):
--   * admin_member_emails_list() / admin_member_emails: the repo's latest definition returns created_at (CAS-1527,
--     "applied live 23 Nov" to production but never given a numbered migration). Staging still had the 0007 shape.
--     Added here as a numbered migration. Adding a column to the view is backward compatible with the current App
--     Store version (it selects user_id, email by name).
--   * complete_membership(p jsonb): production carries the repo body exactly (comments and blank lines included);
--     staging had a comment-stripped copy. Re-created from the repo body so both sides hash the same. Same logic.
--   * rls_auto_enable(): exists on production only (a Supabase-side event-trigger function, not in the repo).
--     Captured verbatim from production's live definition so staging and the repo have it. Add only: the event
--     trigger that calls it is not touched here.
--
-- Safe to re-run; on production every statement is a no-op rewrite of what is already there. NOT applied by the
-- worker: staging applies it automatically (migrate-staging); production is the Lee-gated release step.

-- 1. admin_member_emails_list() + admin_member_emails, with created_at (as schema.sql, CAS-1227 + CAS-1527)
drop view if exists public.admin_member_emails;
drop function if exists public.admin_member_emails_list();
create function public.admin_member_emails_list()
returns table (user_id uuid, email text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, u.created_at
  from auth.users u
  where exists (select 1 from public.analytics_admins a where a.user_id = auth.uid());
$$;
revoke all on function public.admin_member_emails_list() from public, anon;
grant execute on function public.admin_member_emails_list() to authenticated, service_role;
create view public.admin_member_emails with (security_invoker = true) as
  select user_id, email, created_at from public.admin_member_emails_list();
revoke all on public.admin_member_emails from public, anon, authenticated;
grant select on public.admin_member_emails to authenticated, service_role;

-- 2. complete_membership(p jsonb): the repo body (schema.sql / 0002), identical to production's live definition
CREATE OR REPLACE FUNCTION public.complete_membership(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- An existing account (in ANY of the six tables an onboarding draft could touch) keeps what
  -- it has; the draft is discarded, never merged. Deleted cascades rows still count — a soft
  -- delete is still "this account already exists".
  if exists (select 1 from public.cascades     where user_id = auth.uid())
     or exists (select 1 from public.user_prefs   where user_id = auth.uid())
     or exists (select 1 from public.notify_prefs where user_id = auth.uid())
     or exists (select 1 from public.user_films   where user_id = auth.uid())
     or exists (select 1 from public.film_picks   where user_id = auth.uid())
     or exists (select 1 from public.film_watch   where user_id = auth.uid())
  then
    return 'account_exists';
  end if;

  insert into public.cascades (id, user_id, name, criteria, alert_moments, active)
  select
    (elem->>'id')::uuid,
    auth.uid(),
    coalesce(elem->>'name', 'My agent'),
    coalesce(elem->'criteria', '{}'::jsonb),
    coalesce((select array_agg(v) from jsonb_array_elements_text(elem->'alert_moments') as v),
             '{hits_rent,hits_stream}'::text[]),
    coalesce((elem->>'active')::boolean, true)
  from jsonb_array_elements(coalesce(p->'agents', '[]'::jsonb)) as elem;

  insert into public.user_prefs (
    user_id, sub_services, store_services, services_only, taste, watch_windows,
    occasions, touched, never_show, onb_depth, framing, membership_completed_at
  ) values (
    auth.uid(),
    coalesce((select array_agg(v) from jsonb_array_elements_text(p->'prefs'->'sub_services') as v),
             '{}'::text[]),
    coalesce((select array_agg(v) from jsonb_array_elements_text(p->'prefs'->'store_services') as v),
             '{}'::text[]),
    coalesce((p->'prefs'->>'services_only')::boolean, false),
    coalesce(p->'prefs'->'taste', '{}'::jsonb),
    coalesce(p->'prefs'->'watch_windows', '{}'::jsonb),
    p->'prefs'->'occasions',
    (p->'prefs'->>'touched')::boolean,
    (select array_agg(v) from jsonb_array_elements_text(p->'prefs'->'never_show') as v),
    p->'prefs'->>'onb_depth',
    (p->'prefs'->>'framing')::boolean,
    now()
  )
  on conflict (user_id) do update set
    sub_services             = excluded.sub_services,
    store_services            = excluded.store_services,
    services_only             = excluded.services_only,
    taste                     = excluded.taste,
    watch_windows             = excluded.watch_windows,
    occasions                 = excluded.occasions,
    touched                   = excluded.touched,
    never_show                = excluded.never_show,
    onb_depth                 = excluded.onb_depth,
    framing                   = excluded.framing,
    membership_completed_at   = excluded.membership_completed_at;

  insert into public.notify_prefs (user_id, in_app, email_on, email_address, excluded_moments)
  values (
    auth.uid(),
    coalesce((p->'notify'->>'in_app')::boolean, true),
    coalesce((p->'notify'->>'email_on')::boolean, false),
    p->'notify'->>'email_address',
    coalesce((select array_agg(v) from jsonb_array_elements_text(p->'notify'->'excluded_moments') as v),
             '{}'::text[])
  )
  on conflict (user_id) do update set
    in_app            = excluded.in_app,
    email_on          = excluded.email_on,
    email_address     = excluded.email_address,
    excluded_moments  = excluded.excluded_moments;

  return 'created';
end;
$function$;

-- 3. rls_auto_enable(): production's live definition, verbatim
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

insert into public.schema_migrations (version) values ('0022') on conflict do nothing;
