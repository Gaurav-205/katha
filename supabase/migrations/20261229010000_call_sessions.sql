-- M14: a group can ask for a book in one form, and the team arranges a call with them.

-- Interest only. Every book still prints in Classic (TBD-04).
alter table public.projects add column style_interest text not null default 'classic'
  check (style_interest in ('classic', 'comic', 'fantasy'));

create table public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null default 'included' check (kind in ('included', 'extra')),
  status text not null default 'requested' check (status in ('requested', 'scheduled', 'done', 'cancelled')),
  preferred_times text not null default '' check (char_length(preferred_times) <= 500),
  time_zone text not null default 'Asia/Kolkata' check (char_length(time_zone) <= 64),  -- the requester's, for showing times
  scheduled_at timestamptz,
  meeting_url text check (meeting_url ~ '^https://' and char_length(meeting_url) <= 500),
  recording_consent_at timestamptz,             -- set by staff on import: everyone on the call agreed to be recorded
  recording_consent_by uuid references public.profiles(id),
  requested_by uuid not null references public.profiles(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'scheduled' or (scheduled_at is not null and meeting_url is not null))
);
create index call_sessions_project_idx on public.call_sessions(project_id);
create index call_sessions_open_idx on public.call_sessions(created_at) where status in ('requested', 'scheduled');
-- One included call per book; a cancelled one can be replaced.
create unique index call_sessions_one_included on public.call_sessions(project_id)
  where kind = 'included' and status <> 'cancelled';
create trigger call_sessions_updated_at before update on public.call_sessions
  for each row execute function public.set_updated_at();

alter table public.call_sessions enable row level security;
revoke all on public.call_sessions from anon, authenticated;
grant select on public.call_sessions to authenticated;
create policy call_sessions_select on public.call_sessions for select to authenticated
using (public.is_project_member(project_id));

grant select, insert, update on public.call_sessions to katha_api;
grant select on public.call_sessions to katha_worker;
