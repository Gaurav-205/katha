-- StoryBook initial schema
-- Source of truth for data shapes. See docs/architecture.md and docs/product-spec.md.
-- Rules: RLS on every table; browser may only SELECT (via policies below);
-- all writes go through the API/worker using the service role.

-- ============================================================
-- Enums
-- ============================================================
create type public.project_status as enum (
  'DRAFT','COLLECTING','FACT_REVIEW','OUTLINE_APPROVED','CHAPTER_REVIEW',
  'PROOF_REVIEW','APPROVED_EDITION','IN_PRODUCTION','QA_PASSED','SHIPPED','DELIVERED','CANCELLED'
);
create type public.member_role as enum ('organiser','contributor','editor');
create type public.asset_kind as enum ('photo','audio','document','render','export');
create type public.asset_status as enum ('pending_upload','ingested','rejected','deleted');
create type public.contribution_visibility as enum ('private_draft','submitted');
create type public.claim_type as enum ('event','relationship','quote','feeling','detail');
create type public.claim_status as enum ('contributor_reported','corroborated','disputed','unresolved','approved','excluded');
create type public.claim_resolution as enum ('single_account','approximate','both_perspectives','excluded');
create type public.date_precision as enum ('day','month','season','year','unknown');
create type public.question_status as enum ('open','answered','dismissed');
create type public.outline_status as enum ('draft','approved','superseded');
create type public.revision_status as enum ('draft','in_review','approved','superseded');
create type public.review_decision as enum ('approved','objected');
create type public.consent_purpose as enum ('collect','publish_photo','publish_voice','publish_story','portrayal');
create type public.consent_decision as enum ('granted','refused');
create type public.track_status as enum ('candidate','processing','ready','approved','rejected');
create type public.edition_status as enum ('candidate','approved','invalidated','superseded');
create type public.job_status as enum ('queued','running','succeeded','failed','cancelled');
create type public.payment_status as enum ('pending','authorised','paid','refunded','failed');
create type public.fulfilment_status as enum ('not_started','printing','assembling','qa','shipped','delivered','returned');

-- ============================================================
-- Generic updated_at trigger
-- ============================================================
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ============================================================
-- Profiles (one per auth user)
-- ============================================================
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  is_staff boolean not null default false,
  adult_attested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- Projects and membership
-- ============================================================
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id),
  title text not null check (char_length(title) between 1 and 120),
  occasion text not null default '',
  intended_reader text not null default '',
  group_name text not null default '',
  period_text text not null default '',
  status public.project_status not null default 'DRAFT',
  theme_id text not null default 'classic',
  theme_version int not null default 1,
  input_language text not null default 'en',
  output_language text not null default 'en',
  market text,                                   -- TBD-01; null until decided
  episode_count int not null default 6 check (episode_count between 1 and 12),
  contribution_deadline date,
  finish_by date,
  revision_rounds int not null default 2 check (revision_rounds >= 0),
  generation_credits int not null default 20 check (generation_credits >= 0),
  terms_accepted_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.member_role not null,
  joined_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members(user_id);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null check (email = lower(email)),
  role public.member_role not null default 'contributor',
  token_hash text not null unique,              -- sha256 of the raw token; raw token never stored
  expires_at timestamptz not null,
  created_by uuid not null references public.profiles(id),
  claimed_by uuid references public.profiles(id),
  claimed_at timestamptz,
  revoked_at timestamptz,
  resend_count int not null default 0,
  last_sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index invitations_project_idx on public.invitations(project_id);

-- ============================================================
-- Authorisation helpers (used by RLS; SECURITY DEFINER to avoid policy recursion)
-- ============================================================
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_staff from public.profiles p where p.id = auth.uid()), false);
$$;

create or replace function public.project_role(p_project uuid)
returns public.member_role language sql stable security definer set search_path = '' as $$
  select m.role from public.project_members m
  where m.project_id = p_project and m.user_id = auth.uid() and m.revoked_at is null;
$$;

create or replace function public.is_project_member(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_staff() or exists (
    select 1 from public.project_members m
    where m.project_id = p_project and m.user_id = auth.uid() and m.revoked_at is null
  );
$$;

create or replace function public.is_project_manager(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_staff() or public.project_role(p_project) in ('organiser','editor');
$$;

create or replace function public.shares_project(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_members a
    join public.project_members b on a.project_id = b.project_id
    where a.user_id = auth.uid() and b.user_id = p_user
      and a.revoked_at is null and b.revoked_at is null
  );
$$;

-- ============================================================
-- People in the story (not the same as app users)
-- ============================================================
create table public.people (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  display_name text not null,
  aliases text[] not null default '{}',
  relationship_context text not null default '',
  pronunciation text not null default '',
  preferred_phrases text[] not null default '{}',
  disliked_phrases text[] not null default '{}',
  linked_user_id uuid references public.profiles(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index people_project_idx on public.people(project_id);
create trigger people_updated_at before update on public.people
  for each row execute function public.set_updated_at();

-- ============================================================
-- Contributions and assets
-- ============================================================
create table public.contributions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  title text not null default '',
  body_text text not null default '',
  context jsonb not null default '{}'::jsonb,   -- {who, when, where, before, after, misunderstood, recognisable}; values may be "dont_remember"
  visibility public.contribution_visibility not null default 'private_draft',
  exclude_from_book boolean not null default false,
  submitted_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index contributions_project_idx on public.contributions(project_id);
create trigger contributions_updated_at before update on public.contributions
  for each row execute function public.set_updated_at();

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  contribution_id uuid references public.contributions(id) on delete set null,
  derived_from uuid references public.assets(id),  -- previews, transcodes, processed tracks
  uploaded_by uuid references public.profiles(id), -- null for system-generated
  kind public.asset_kind not null,
  storage_key text not null unique,
  mime_type text not null,
  byte_size bigint check (byte_size >= 0),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  width int,
  height int,
  duration_ms int,
  caption text not null default '',
  exif_taken_at timestamptz,                       -- a suggestion only, never an approved date
  status public.asset_status not null default 'pending_upload',
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assets_project_idx on public.assets(project_id);
create index assets_contribution_idx on public.assets(contribution_id);
create trigger assets_updated_at before update on public.assets
  for each row execute function public.set_updated_at();

create or replace function public.can_see_contribution(p_contribution uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.contributions c
    where c.id = p_contribution
      and public.is_project_member(c.project_id)
      and (c.author_id = auth.uid() or c.visibility = 'submitted')
  );
$$;

create or replace function public.can_see_asset(p_asset uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assets a
    where a.id = p_asset
      and a.status <> 'deleted'
      and public.is_project_member(a.project_id)
      and (
        a.uploaded_by = auth.uid()
        or a.contribution_id is null
        or public.can_see_contribution(a.contribution_id)
      )
  );
$$;

-- ============================================================
-- Transcripts
-- ============================================================
create table public.transcripts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  contribution_id uuid references public.contributions(id) on delete cascade,
  language text not null,
  provider text not null,
  model text not null,
  speaker_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index transcripts_asset_idx on public.transcripts(asset_id);

create table public.transcript_segments (
  id uuid primary key default gen_random_uuid(),
  transcript_id uuid not null references public.transcripts(id) on delete cascade,
  idx int not null,
  start_ms int not null check (start_ms >= 0),
  end_ms int not null,
  speaker_label text,
  original_text text not null,
  text text not null,
  corrected_by uuid references public.profiles(id),
  corrected_at timestamptz,
  version int not null default 1,
  unique (transcript_id, idx),
  check (end_ms >= start_ms)
);

-- ============================================================
-- Claims, sources, questions
-- ============================================================
create table public.claims (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  statement text not null,
  type public.claim_type not null,
  date_text text not null default '',
  date_start date,
  date_end date,
  date_precision public.date_precision not null default 'unknown',
  date_from_metadata_only boolean not null default false,
  location text not null default '',
  quote_text text,
  feeling_owner_person_id uuid references public.people(id),
  status public.claim_status not null default 'contributor_reported',
  resolution public.claim_resolution,
  resolution_note text,
  resolved_by uuid references public.profiles(id),
  resolved_at timestamptz,
  created_by_job uuid,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (date_end is null or date_start is null or date_end >= date_start),
  check (type <> 'quote' or quote_text is not null)
);
create index claims_project_idx on public.claims(project_id);
create trigger claims_updated_at before update on public.claims
  for each row execute function public.set_updated_at();

create table public.claim_sources (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.claims(id) on delete cascade,
  contribution_id uuid references public.contributions(id) on delete cascade,
  transcript_segment_id uuid references public.transcript_segments(id) on delete cascade,
  asset_id uuid references public.assets(id) on delete cascade,
  excerpt text not null default '',
  check (num_nonnulls(contribution_id, transcript_segment_id, asset_id) >= 1)
);
create index claim_sources_claim_idx on public.claim_sources(claim_id);

create table public.claim_people (
  claim_id uuid not null references public.claims(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  primary key (claim_id, person_id)
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  claim_id uuid references public.claims(id) on delete cascade,
  asked_to uuid references public.profiles(id),
  text text not null,
  answer text,
  status public.question_status not null default 'open',
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index questions_project_idx on public.questions(project_id);

-- ============================================================
-- Outline, episodes, chapters
-- ============================================================
create table public.outlines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  version int not null,
  status public.outline_status not null default 'draft',
  ordering text not null default 'chronological' check (ordering in ('chronological','thematic')),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  created_by_job uuid,
  created_at timestamptz not null default now(),
  unique (project_id, version)
);

create table public.episodes (
  id uuid primary key default gen_random_uuid(),
  outline_id uuid not null references public.outlines(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  position int not null check (position >= 1),
  title text not null,
  summary text not null default '',
  unique (outline_id, position)
);

create table public.episode_items (
  episode_id uuid not null references public.episodes(id) on delete cascade,
  item_type text not null check (item_type in ('claim','person','photo','audio_segment')),
  item_id uuid not null,
  position int not null default 0,
  primary key (episode_id, item_type, item_id)
);

create table public.chapter_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  episode_id uuid not null references public.episodes(id) on delete cascade,
  version int not null,
  base_version int,                               -- the version this edit started from
  title text not null,
  passages jsonb not null,                        -- [{id, text, claimIds[], kind}]
  check_results jsonb,                            -- output of chapter.check
  status public.revision_status not null default 'draft',
  editor_id uuid references public.profiles(id),
  created_by_job uuid,
  prompt_version text,
  model text,
  created_at timestamptz not null default now(),
  unique (episode_id, version)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  target_type text not null,
  target_id uuid not null,
  author_id uuid not null references public.profiles(id),
  body text not null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index comments_target_idx on public.comments(target_type, target_id);

-- ============================================================
-- Audio tracks
-- ============================================================
create table public.audio_tracks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  episode_id uuid not null references public.episodes(id) on delete cascade,
  treatment text not null default 'hear_the_memory' check (treatment in ('hear_the_memory','hear_the_chapter')),
  source_asset_id uuid not null references public.assets(id),
  source_start_ms int not null default 0,
  source_end_ms int,
  speaker_person_id uuid references public.people(id),
  edits jsonb not null default '[]'::jsonb,       -- cuts, fades, gain; original never modified
  processed_asset_id uuid references public.assets(id),
  sha256 text,
  duration_ms int,
  loudness_lufs numeric(5,2),
  status public.track_status not null default 'candidate',
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index audio_tracks_episode_idx on public.audio_tracks(episode_id);
create trigger audio_tracks_updated_at before update on public.audio_tracks
  for each row execute function public.set_updated_at();

-- ============================================================
-- Reviews (approve/object) and consents — always version-bound
-- ============================================================
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id),
  target_type text not null,                      -- 'outline' | 'chapter_revision' | 'audio_track' | 'edition'
  target_id uuid not null,
  target_version int not null,
  decision public.review_decision not null,
  reason text,
  sensitive boolean not null default false,
  stale boolean not null default false,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index reviews_target_idx on public.reviews(target_type, target_id);

create table public.consents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  person_id uuid references public.people(id),
  purpose public.consent_purpose not null,
  target_type text not null,                      -- 'asset' | 'contribution' | 'audio_track' | 'chapter_revision' | 'project'
  target_id uuid not null,
  target_version int not null default 1,
  decision public.consent_decision not null,
  withdrawn_at timestamptz,
  stale boolean not null default false,
  created_at timestamptz not null default now()
);
create index consents_target_idx on public.consents(target_type, target_id);

-- ============================================================
-- Editions (immutable snapshots)
-- ============================================================
create table public.editions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  version int not null,
  status public.edition_status not null default 'candidate',
  theme_id text not null,
  theme_version int not null,
  print_spec jsonb not null,
  snapshot jsonb not null,                        -- {refs:[{type,id,version,sha256?}], chapters:[...], tracks:[...]}
  manifest jsonb,                                 -- edition-manifest.json once exported
  export_asset_id uuid references public.assets(id),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  invalidated_reason text,
  created_at timestamptz not null default now(),
  unique (project_id, version)
);
create index editions_snapshot_refs_idx on public.editions using gin ((snapshot->'refs'));

create or replace function public.invalidate_dependants(
  p_project uuid, p_target_type text, p_target_id uuid, p_reason text
) returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.reviews set stale = true
   where project_id = p_project and target_type = p_target_type and target_id = p_target_id and not stale;

  update public.consents set stale = true
   where project_id = p_project and target_type = p_target_type and target_id = p_target_id and not stale;

  update public.editions
     set status = 'invalidated', invalidated_reason = p_reason
   where project_id = p_project
     and status in ('candidate','approved')
     and snapshot->'refs' @> jsonb_build_array(jsonb_build_object('type', p_target_type, 'id', p_target_id::text));
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ============================================================
-- Jobs (durable queue)
-- ============================================================
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  operation text not null,
  idempotency_key text not null unique,
  input jsonb not null default '{}'::jsonb,
  status public.job_status not null default 'queued',
  attempts int not null default 0,
  max_attempts int not null default 3,
  run_after timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  progress int not null default 0 check (progress between 0 and 100),
  progress_note text,
  output jsonb,
  error text,
  credit_cost int not null default 0 check (credit_cost >= 0),
  requested_by uuid references public.profiles(id),
  provider text,
  model text,
  cost_micros bigint not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_claim_idx on public.jobs(status, run_after);
create index jobs_project_idx on public.jobs(project_id);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

create or replace function public.enqueue_job(
  p_project uuid,
  p_operation text,
  p_idempotency_key text,
  p_input jsonb,
  p_credit_cost int default 0,
  p_requested_by uuid default null,
  p_max_attempts int default 3
) returns public.jobs language plpgsql security definer set search_path = '' as $$
declare
  existing public.jobs;
  created public.jobs;
begin
  select * into existing from public.jobs where idempotency_key = p_idempotency_key;
  if found then
    return existing;
  end if;

  if p_credit_cost > 0 then
    update public.projects
       set generation_credits = generation_credits - p_credit_cost
     where id = p_project and generation_credits >= p_credit_cost;
    if not found then
      raise exception 'insufficient_credits' using errcode = 'P0001';
    end if;
  end if;

  insert into public.jobs (project_id, operation, idempotency_key, input, credit_cost, requested_by, max_attempts)
  values (p_project, p_operation, p_idempotency_key, p_input, p_credit_cost, p_requested_by, p_max_attempts)
  on conflict (idempotency_key) do nothing
  returning * into created;

  if created.id is null then
    -- lost a race: refund and return the winner
    if p_credit_cost > 0 then
      update public.projects set generation_credits = generation_credits + p_credit_cost where id = p_project;
    end if;
    select * into existing from public.jobs where idempotency_key = p_idempotency_key;
    return existing;
  end if;

  return created;
end;
$$;

create or replace function public.claim_next_job(
  p_worker text,
  p_lease_seconds int,
  p_operations text[] default null
) returns setof public.jobs language plpgsql security definer set search_path = '' as $$
begin
  return query
  with next_job as (
    select j.id from public.jobs j
     where j.attempts < j.max_attempts
       and (p_operations is null or j.operation = any(p_operations))
       and (
         (j.status = 'queued' and j.run_after <= now())
         or (j.status = 'running' and j.lease_expires_at < now())
       )
     order by j.run_after, j.created_at
     for update skip locked
     limit 1
  )
  update public.jobs j
     set status = 'running',
         lease_owner = p_worker,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         attempts = j.attempts + 1,
         started_at = coalesce(j.started_at, now()),
         error = null
    from next_job
   where j.id = next_job.id
  returning j.*;
end;
$$;

create or replace function public.heartbeat_job(
  p_job uuid, p_worker text, p_lease_seconds int, p_progress int default null, p_note text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.jobs
     set lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         progress = coalesce(p_progress, progress),
         progress_note = coalesce(p_note, progress_note)
   where id = p_job and lease_owner = p_worker and status = 'running';
  return found;
end;
$$;

create or replace function public.complete_job(
  p_job uuid, p_worker text, p_output jsonb,
  p_provider text default null, p_model text default null, p_cost_micros bigint default 0
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.jobs
     set status = 'succeeded', output = p_output, progress = 100,
         provider = coalesce(p_provider, provider), model = coalesce(p_model, model),
         cost_micros = cost_micros + coalesce(p_cost_micros, 0),
         finished_at = now(), lease_owner = null, lease_expires_at = null
   where id = p_job and lease_owner = p_worker and status = 'running';
  return found;
end;
$$;

create or replace function public.fail_job(
  p_job uuid, p_worker text, p_error text, p_retryable boolean default true
) returns public.job_status language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs;
  next_status public.job_status;
begin
  select * into j from public.jobs where id = p_job and lease_owner = p_worker and status = 'running' for update;
  if not found then
    return null;
  end if;

  if p_retryable and j.attempts < j.max_attempts then
    next_status := 'queued';
    update public.jobs
       set status = 'queued', error = p_error, lease_owner = null, lease_expires_at = null,
           run_after = now() + make_interval(secs => 30 * power(2, j.attempts - 1)::int)
     where id = p_job;
  else
    next_status := 'failed';
    update public.jobs
       set status = 'failed', error = p_error, lease_owner = null, lease_expires_at = null, finished_at = now()
     where id = p_job;
    if j.credit_cost > 0 and j.project_id is not null then
      update public.projects set generation_credits = generation_credits + j.credit_cost where id = j.project_id;
    end if;
  end if;
  return next_status;
end;
$$;

-- Jobs whose lease expired on their last allowed attempt: mark failed and refund.
create or replace function public.fail_exhausted_jobs()
returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  with dead as (
    update public.jobs
       set status = 'failed', error = coalesce(error, 'lease expired on final attempt'),
           lease_owner = null, lease_expires_at = null, finished_at = now()
     where status = 'running' and lease_expires_at < now() and attempts >= max_attempts
    returning project_id, credit_cost
  ), refunds as (
    update public.projects p
       set generation_credits = p.generation_credits + d.total
      from (select project_id, sum(credit_cost)::int as total from dead
             where credit_cost > 0 and project_id is not null group by project_id) d
     where p.id = d.project_id
    returning p.id
  )
  select count(*) into n from dead;
  return n;
end;
$$;

-- Only server-side code may run queue and invalidation functions.
revoke execute on function public.enqueue_job(uuid, text, text, jsonb, int, uuid, int) from public, anon, authenticated;
revoke execute on function public.claim_next_job(text, int, text[]) from public, anon, authenticated;
revoke execute on function public.heartbeat_job(uuid, text, int, int, text) from public, anon, authenticated;
revoke execute on function public.complete_job(uuid, text, jsonb, text, text, bigint) from public, anon, authenticated;
revoke execute on function public.fail_job(uuid, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.fail_exhausted_jobs() from public, anon, authenticated;
revoke execute on function public.invalidate_dependants(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.enqueue_job(uuid, text, text, jsonb, int, uuid, int) to service_role;
grant execute on function public.claim_next_job(text, int, text[]) to service_role;
grant execute on function public.heartbeat_job(uuid, text, int, int, text) to service_role;
grant execute on function public.complete_job(uuid, text, jsonb, text, text, bigint) to service_role;
grant execute on function public.fail_job(uuid, text, text, boolean) to service_role;
grant execute on function public.fail_exhausted_jobs() to service_role;
grant execute on function public.invalidate_dependants(uuid, text, uuid, text) to service_role;

-- ============================================================
-- Orders, physical units, audit
-- ============================================================
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  edition_id uuid references public.editions(id),
  copies int not null default 1 check (copies >= 1),
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  payment_provider text,
  provider_ref text unique,                       -- makes webhook handling idempotent
  payment_status public.payment_status not null default 'pending',
  fulfilment_status public.fulfilment_status not null default 'not_started',
  shipping_address jsonb,
  tracking_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

create table public.device_units (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  edition_id uuid not null references public.editions(id),
  serial text not null unique,
  loaded_checksums jsonb,                         -- {"1": "<sha256>", ...} as read back after loading
  qa_checklist jsonb,                             -- each item: {key, passed, note}
  qa_passed boolean not null default false,
  inspected_by uuid references public.profiles(id),
  inspected_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  project_id uuid references public.projects(id) on delete set null,
  actor_id uuid references public.profiles(id),
  action text not null,
  target_type text,
  target_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_events_project_idx on public.audit_events(project_id, created_at);

-- ============================================================
-- Row level security: SELECT-only policies for the browser.
-- No insert/update/delete policies exist for anon/authenticated, so direct writes are refused.
-- ============================================================
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.invitations enable row level security;
alter table public.people enable row level security;
alter table public.contributions enable row level security;
alter table public.assets enable row level security;
alter table public.transcripts enable row level security;
alter table public.transcript_segments enable row level security;
alter table public.claims enable row level security;
alter table public.claim_sources enable row level security;
alter table public.claim_people enable row level security;
alter table public.questions enable row level security;
alter table public.outlines enable row level security;
alter table public.episodes enable row level security;
alter table public.episode_items enable row level security;
alter table public.chapter_revisions enable row level security;
alter table public.comments enable row level security;
alter table public.audio_tracks enable row level security;
alter table public.reviews enable row level security;
alter table public.consents enable row level security;
alter table public.editions enable row level security;
alter table public.jobs enable row level security;
alter table public.orders enable row level security;
alter table public.device_units enable row level security;
alter table public.audit_events enable row level security;

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_staff() or public.shares_project(id));

create policy projects_select on public.projects for select to authenticated
  using (public.is_project_member(id));

create policy project_members_select on public.project_members for select to authenticated
  using (public.is_project_member(project_id));

create policy invitations_select on public.invitations for select to authenticated
  using (public.is_project_manager(project_id));

create policy people_select on public.people for select to authenticated
  using (public.is_project_member(project_id));

create policy contributions_select on public.contributions for select to authenticated
  using (public.is_project_member(project_id) and (author_id = auth.uid() or visibility = 'submitted'));

create policy assets_select on public.assets for select to authenticated
  using (public.can_see_asset(id));

create policy transcripts_select on public.transcripts for select to authenticated
  using (public.is_project_member(project_id)
         and (contribution_id is null or public.can_see_contribution(contribution_id)));

create policy transcript_segments_select on public.transcript_segments for select to authenticated
  using (exists (
    select 1 from public.transcripts t
    where t.id = transcript_id
      and public.is_project_member(t.project_id)
      and (t.contribution_id is null or public.can_see_contribution(t.contribution_id))
  ));

create policy claims_select on public.claims for select to authenticated
  using (public.is_project_member(project_id));

create policy claim_sources_select on public.claim_sources for select to authenticated
  using (exists (select 1 from public.claims c where c.id = claim_id and public.is_project_member(c.project_id)));

create policy claim_people_select on public.claim_people for select to authenticated
  using (exists (select 1 from public.claims c where c.id = claim_id and public.is_project_member(c.project_id)));

create policy questions_select on public.questions for select to authenticated
  using (public.is_project_member(project_id) and (asked_to = auth.uid() or public.is_project_manager(project_id)));

create policy outlines_select on public.outlines for select to authenticated
  using (public.is_project_member(project_id));

create policy episodes_select on public.episodes for select to authenticated
  using (public.is_project_member(project_id));

create policy episode_items_select on public.episode_items for select to authenticated
  using (exists (select 1 from public.episodes e where e.id = episode_id and public.is_project_member(e.project_id)));

create policy chapter_revisions_select on public.chapter_revisions for select to authenticated
  using (public.is_project_member(project_id));

create policy comments_select on public.comments for select to authenticated
  using (public.is_project_member(project_id));

create policy audio_tracks_select on public.audio_tracks for select to authenticated
  using (public.is_project_member(project_id));

create policy reviews_select on public.reviews for select to authenticated
  using (public.is_project_member(project_id));

create policy consents_select on public.consents for select to authenticated
  using (user_id = auth.uid() or public.is_project_manager(project_id));

create policy editions_select on public.editions for select to authenticated
  using (public.is_project_member(project_id));

create policy jobs_select on public.jobs for select to authenticated
  using (project_id is not null and (requested_by = auth.uid() or public.is_project_manager(project_id)));

create policy orders_select on public.orders for select to authenticated
  using (public.is_staff() or public.project_role(project_id) = 'organiser');

create policy device_units_select on public.device_units for select to authenticated
  using (public.is_staff());

create policy audit_events_select on public.audit_events for select to authenticated
  using (public.is_staff());

-- ============================================================
-- Storage bucket (Supabase Storage). Private; no storage.objects policies for
-- anon/authenticated, so only server-side S3 credentials or the service role can access it.
-- ============================================================
insert into storage.buckets (id, name, public)
values ('storybook-private', 'storybook-private', false)
on conflict (id) do nothing;
