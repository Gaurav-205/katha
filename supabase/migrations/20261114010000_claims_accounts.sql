-- M4: keep each person's account on a claim's sources (so disputed claims show both side by side),
-- and hold "new people mentioned" as suggestions for the editor instead of creating people rows.

alter table public.claim_sources
  add column account jsonb not null default '{}'::jsonb;  -- {dateText, dateStart, dateEnd, datePrecision, location} as this source tells it

alter table public.claims
  add column prompt_version text,   -- e.g. extract-claims.v1; traceability with created_by_job (provider, model on the job)
  add column origin_contribution_id uuid references public.contributions(id) on delete set null;
create index claims_origin_idx on public.claims(origin_contribution_id);

create table public.person_suggestions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  context text not null default '',
  contribution_id uuid references public.contributions(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'ignored')),
  person_id uuid references public.people(id) on delete set null,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_by_job uuid,
  created_at timestamptz not null default now(),
  unique (project_id, name, contribution_id)
);
create index person_suggestions_project_idx on public.person_suggestions(project_id);

alter table public.person_suggestions enable row level security;
create policy person_suggestions_select on public.person_suggestions for select to authenticated
  using (public.is_project_manager(project_id));
