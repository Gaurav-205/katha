-- M3: transcript correction history and one transcript per recording per provider/model.

-- Exactly one transcript per recording for a given provider and model, even if a worker restarts mid-job.
create unique index transcripts_asset_provider_model_uq on public.transcripts (asset_id, provider, model);

-- Every correction to a segment, so people can see what changed and who changed it.
-- `transcript_segments.original_text` (the provider's words) is never changed.
create table public.transcript_segment_edits (
  id uuid primary key default gen_random_uuid(),
  segment_id uuid not null references public.transcript_segments(id) on delete cascade,
  version int not null,                 -- segment version this edit produced
  previous_text text not null,
  text text not null,
  edited_by uuid not null references public.profiles(id),
  edited_at timestamptz not null default now(),
  unique (segment_id, version)
);
create index transcript_segment_edits_segment_idx on public.transcript_segment_edits (segment_id);

alter table public.transcript_segment_edits enable row level security;

-- Same visibility as the segment itself (and so as the recording's contribution).
create policy transcript_segment_edits_select on public.transcript_segment_edits for select to authenticated
  using (exists (
    select 1 from public.transcript_segments s
      join public.transcripts t on t.id = s.transcript_id
     where s.id = segment_id
       and public.is_project_member(t.project_id)
       and (t.contribution_id is null or public.can_see_contribution(t.contribution_id))
  ));
