-- M15: a group call becomes one private draft per person. The transcript itself is never stored.
alter table public.contributions add column source_call_id uuid references public.call_sessions(id) on delete set null;
alter table public.contributions add column source_part int check (source_part >= 1);
-- Importing the same call twice can never make a second copy of someone's words.
create unique index contributions_one_per_call_part on public.contributions(source_call_id, author_id, source_part)
  where source_call_id is not null;
