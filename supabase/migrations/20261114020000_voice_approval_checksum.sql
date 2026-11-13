-- M7: a speaker's approval of their voice is bound to the exact processed file, not just the track version.
alter table public.consents add column target_sha256 text check (target_sha256 is null or target_sha256 ~ '^[0-9a-f]{64}$');
