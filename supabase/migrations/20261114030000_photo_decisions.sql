-- M8: what the group decided about a low-resolution photo (smaller, replace, accept with a note, exclude).
create table public.photo_decisions (
  project_id uuid not null references public.projects(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  decision text not null check (decision in ('smaller', 'replace', 'accept', 'exclude')),
  note text not null default '',
  decided_by uuid not null references public.profiles(id),
  decided_at timestamptz not null default now(),
  primary key (project_id, asset_id),
  check (decision <> 'accept' or note <> '')
);

alter table public.photo_decisions enable row level security;
create policy photo_decisions_select on public.photo_decisions for select to authenticated
  using (public.is_project_member(project_id));
