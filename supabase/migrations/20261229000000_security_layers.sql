-- M12 security layers. Each part limits the damage when another part fails. See docs/security.md.

-- ============================================================
-- 1. Staff need two factors. A stolen email inbox alone must never open other people's books.
-- ============================================================
-- auth.jwt() is filled by PostgREST for browser reads and by the API's actAs() for its own checks.
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and coalesce((select p.is_staff from public.profiles p where p.id = auth.uid()), false);
$$;

-- Supabase lets a one-factor session enrol the FIRST authenticator. So an account must already have one before it
-- can become staff; otherwise whoever holds the inbox could enrol their own.
create or replace function public.require_factor_for_staff()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_staff and (tg_op = 'INSERT' or not old.is_staff) and not exists (
    select 1 from auth.mfa_factors f where f.user_id = new.id and f.status = 'verified'
  ) then
    raise exception 'staff_needs_authenticator: set up an authenticator app at /verify first' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.require_factor_for_staff() from public, anon, authenticated;
create trigger profiles_staff_factor before insert or update of is_staff on public.profiles
  for each row execute function public.require_factor_for_staff();
-- Staff from before this migration: no authenticator, no staff rights, until they set one up and are added again.
update public.profiles p set is_staff = false
 where p.is_staff and not exists (
   select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified');

-- ============================================================
-- 2. Browser roles can only read. RLS already refuses writes; this removes the table rights as well
--    (TRUNCATE, for one, is not covered by RLS). New tables start the same way.
-- ============================================================
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger on tables from authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- ============================================================
-- 3. Shared rate limits, so a limit holds however many API instances run.
-- ============================================================
create unlogged table public.rate_limits (
  key text primary key,                 -- '<limit name>:<user id or hashed address>'
  hits int not null,
  expires_at timestamptz not null
);
create index rate_limits_expires_idx on public.rate_limits(expires_at);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- Counts one hit in a fixed window and returns the total so far.
create or replace function public.hit_rate_limit(p_key text, p_window_seconds int)
returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  insert into public.rate_limits as r (key, hits, expires_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update
     set hits = case when r.expires_at <= now() then 1 else r.hits + 1 end,
         expires_at = case when r.expires_at <= now() then excluded.expires_at else r.expires_at end
  returning hits into n;
  if random() < 0.01 then
    delete from public.rate_limits where key in (
      select key from public.rate_limits where expires_at < now() limit 1000 for update skip locked);
  end if;
  return n;
end;
$$;
revoke execute on function public.hit_rate_limit(text, int) from public, anon, authenticated;

-- ============================================================
-- 4. The audit trail is append-only, for everyone including the owner login.
-- ============================================================
create or replace function public.audit_is_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- The one allowed change: deleting a book clears project_id (foreign key, on delete set null).
  if tg_op = 'UPDATE' and new.project_id is null and old.project_id is not null
     and (to_jsonb(new) - 'project_id') = (to_jsonb(old) - 'project_id') then
    return new;
  end if;
  raise exception 'audit_events is append-only' using errcode = 'P0001';
end;
$$;
revoke execute on function public.audit_is_append_only() from public, anon, authenticated;
create trigger audit_events_append_only before update or delete on public.audit_events
  for each row execute function public.audit_is_append_only();
create trigger audit_events_no_truncate before truncate on public.audit_events
  for each statement execute function public.audit_is_append_only();

-- ============================================================
-- 5. Deleting a book: the organiser asks, there is a grace period, then the worker removes files and rows.
-- ============================================================
alter table public.projects add column delete_after timestamptz;
alter table public.projects add column delete_requested_by uuid references public.profiles(id);
create index projects_delete_after_idx on public.projects(delete_after) where delete_after is not null;
alter table public.assets add column purged_at timestamptz;   -- set once the stored file is gone

-- ============================================================
-- 6. A job can wait without using up an attempt (daily AI spending cap per book).
-- ============================================================
create or replace function public.defer_job(p_job uuid, p_worker text, p_seconds int, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.jobs
     set status = 'queued', attempts = greatest(attempts - 1, 0), error = p_reason,
         lease_owner = null, lease_expires_at = null, run_after = now() + make_interval(secs => p_seconds)
   where id = p_job and lease_owner = p_worker and status = 'running';
  return found;
end;
$$;
revoke execute on function public.defer_job(uuid, text, int, text) from public, anon, authenticated;

-- Jobs added in one transaction shared one timestamp, so their order was left to chance. Now they run in the order added.
alter table public.jobs alter column created_at set default clock_timestamp();

-- Lets the API ask "is this email already in the book?" without reading auth.users.
create or replace function public.is_member_email(p_project uuid, p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_members m join auth.users u on u.id = m.user_id
     where m.project_id = p_project and m.revoked_at is null and lower(u.email) = lower(p_email));
$$;
revoke execute on function public.is_member_email(uuid, text) from public, anon, authenticated;

-- ============================================================
-- 7. Separate logins for the API and the worker. Neither can change the schema, make someone staff, or edit the
--    audit trail. They bypass RLS (the API checks access itself, rule 2) but only reach what is granted here.
--    They cannot log in until a password is set: docs/staging.md. A new table needs its own grants.
-- ============================================================
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'katha_api') then
    create role katha_api nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'katha_worker') then
    create role katha_worker nologin bypassrls;
  end if;
end;
$$;
alter role katha_api set statement_timeout = '20s';
alter role katha_api set idle_in_transaction_session_timeout = '30s';
alter role katha_worker set idle_in_transaction_session_timeout = '5min';

grant usage on schema public to katha_api, katha_worker;
grant select on all tables in schema public to katha_api, katha_worker;
revoke all on public.rate_limits from katha_api, katha_worker;

grant insert on
  public.assets, public.audio_tracks, public.audit_events, public.chapter_revisions, public.claim_people,
  public.comments, public.consents, public.contributions, public.device_units, public.editions,
  public.episode_items, public.episodes, public.invitations, public.orders, public.outlines, public.people,
  public.photo_decisions, public.project_members, public.projects, public.questions, public.reviews,
  public.transcript_segment_edits to katha_api;
grant update on
  public.assets, public.audio_tracks, public.chapter_revisions, public.claim_sources, public.claims,
  public.consents, public.contributions, public.device_units, public.editions, public.invitations,
  public.orders, public.outlines, public.people, public.person_suggestions, public.photo_decisions,
  public.project_members, public.projects, public.questions, public.reviews, public.transcript_segments,
  public.transcripts to katha_api;
-- Never is_staff: a hole in the API must not be able to create staff.
grant update (display_name, adult_attested_at) on public.profiles to katha_api;
grant delete on public.claims to katha_api;

grant insert on
  public.assets, public.audit_events, public.chapter_revisions, public.claim_people, public.claim_sources,
  public.claims, public.episode_items, public.episodes, public.outlines, public.people,
  public.person_suggestions, public.questions, public.transcript_segments, public.transcripts to katha_worker;
grant update on
  public.assets, public.audio_tracks, public.chapter_revisions, public.claim_sources, public.claims,
  public.editions, public.outlines to katha_worker;
grant delete on public.claims, public.person_suggestions, public.projects to katha_worker;

grant execute on function
  public.enqueue_job(uuid, text, text, jsonb, int, uuid, int),
  public.invalidate_dependants(uuid, text, uuid, text),
  public.hit_rate_limit(text, int) to katha_api, katha_worker;
grant execute on function
  public.can_see_asset(uuid), public.can_see_contribution(uuid), public.is_member_email(uuid, text) to katha_api;
grant execute on function
  public.claim_next_job(text, int, text[]), public.heartbeat_job(uuid, text, int, int, text),
  public.complete_job(uuid, text, jsonb, text, text, bigint), public.fail_job(uuid, text, text, boolean),
  public.defer_job(uuid, text, int, text), public.fail_exhausted_jobs() to katha_worker;
