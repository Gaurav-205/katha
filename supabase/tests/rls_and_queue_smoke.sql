-- Smoke test for RLS isolation, private drafts, the job queue and edition invalidation.
-- Passed against the init migration on 2026-11-13 (Postgres 16 with auth/storage stubs).
-- Run against LOCAL Supabase only: psql "$LOCAL_DB_URL" -f supabase/tests/rls_and_queue_smoke.sql
-- Everything runs in one transaction and is rolled back. Each line prints '<check> (expect N)|<actual>'.
-- Milestone M1 converts this into automated assertions (pgTAP or Vitest).
begin;
-- users: A organiser P1, B contributor P1, C organiser P2
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-00000000000a','a@x'),('00000000-0000-0000-0000-00000000000b','b@x'),('00000000-0000-0000-0000-00000000000c','c@x');
select 'profiles auto-created', count(*) from public.profiles;
insert into public.projects(id,owner_id,title) values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','P1'),
 ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000c','P2');
insert into public.project_members values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','organiser',now(),null),
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','contributor',now(),null),
 ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000c','organiser',now(),null);
insert into public.contributions(id,project_id,author_id,body_text) values
 ('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','B draft');
insert into public.assets(id,project_id,contribution_id,uploaded_by,kind,storage_key,mime_type) values
 ('40000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-00000000000b','photo','k1','image/jpeg');

-- As B (author)
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select 'B sees own draft (expect 1)', count(*) from public.contributions;
select 'B sees own draft asset (expect 1)', count(*) from public.assets;
-- As A (organiser): must NOT see B's draft
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select 'A sees B draft (expect 0)', count(*) from public.contributions;
select 'A sees B draft asset (expect 0)', count(*) from public.assets;
select 'A sees P1 (expect 1)', count(*) from public.projects;
-- Direct write attempt must fail
savepoint s1; insert into public.projects(owner_id,title) values ('00000000-0000-0000-0000-00000000000a','hack'); rollback to savepoint s1;
savepoint s1b; update public.projects set title='x'; rollback to savepoint s1b;
select 'A update affected rows (expect P1 title unchanged below)';
-- As C: other project isolation
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select 'C sees projects (expect 1 = P2 only)', count(*), string_agg(title, ',') from public.projects;
select 'C sees P1 members (expect 1, own row only)', count(*) from public.project_members;
-- authenticated cannot run queue functions
savepoint s2; select public.enqueue_job('10000000-0000-0000-0000-000000000001','x','k','{}'::jsonb); rollback to savepoint s2;
reset role;
select 'P1 title still', title from public.projects where id='10000000-0000-0000-0000-000000000001';

-- Submit, then A sees it
update public.contributions set visibility='submitted', submitted_at=now();
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select 'A sees submitted (expect 1)', count(*) from public.contributions;
select 'A sees submitted asset (expect 1)', count(*) from public.assets;
reset role;

-- Queue as service_role
set role service_role;
update public.projects set generation_credits = 3 where id='10000000-0000-0000-0000-000000000001';
select 'enqueue1', (public.enqueue_job('10000000-0000-0000-0000-000000000001','chapter.draft','key-1','{}'::jsonb,2)).status;
select 'enqueue same key (idempotent)', (public.enqueue_job('10000000-0000-0000-0000-000000000001','chapter.draft','key-1','{}'::jsonb,2)).status;
select 'credits after (expect 1)', generation_credits from public.projects where id='10000000-0000-0000-0000-000000000001';
select 'enqueue over budget (expect error)';
savepoint s3; select public.enqueue_job('10000000-0000-0000-0000-000000000001','chapter.draft','key-2','{}'::jsonb,2); rollback to savepoint s3;
select 'jobs (expect 1)', count(*) from public.jobs;
select 'claim', id is not null, attempts, status from public.claim_next_job('w1', 60);
select 'claim again (expect none)', count(*) from public.claim_next_job('w2', 60);
select 'fail retry ->', public.fail_job((select id from public.jobs limit 1),'w1','boom',true);
update public.jobs set run_after = now();
select 'reclaim', attempts from public.claim_next_job('w1', 60);
update public.jobs set max_attempts = 2;
select 'final fail ->', public.fail_job((select id from public.jobs limit 1),'w1','boom again',true);
select 'credits refunded (expect 3)', generation_credits from public.projects where id='10000000-0000-0000-0000-000000000001';
-- lease expiry recovery
select 'enqueue3', (public.enqueue_job('10000000-0000-0000-0000-000000000001','transcribe','key-3','{}'::jsonb)).status;
select 'claim3', attempts from public.claim_next_job('w1', 60);
update public.jobs set lease_expires_at = now() - interval '1 second' where idempotency_key='key-3';
select 'reclaim after expired lease by w2', lease_owner, attempts from public.claim_next_job('w2', 60);
select 'heartbeat by old worker (expect f)', public.heartbeat_job((select id from public.jobs where idempotency_key='key-3'),'w1',60);
select 'complete by w2 (expect t)', public.complete_job((select id from public.jobs where idempotency_key='key-3'),'w2','{"ok":true}');

-- Invalidation
insert into public.editions(project_id,version,status,theme_id,theme_version,print_spec,snapshot) values
 ('10000000-0000-0000-0000-000000000001',1,'approved','classic',1,'{}',
  '{"refs":[{"type":"chapter_revision","id":"50000000-0000-0000-0000-000000000005","version":1}]}');
insert into public.reviews(project_id,reviewer_id,target_type,target_id,target_version,decision) values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','chapter_revision','50000000-0000-0000-0000-000000000005',1,'approved');
select 'invalidated editions (expect 1)', public.invalidate_dependants('10000000-0000-0000-0000-000000000001','chapter_revision','50000000-0000-0000-0000-000000000005','chapter edited');
select 'edition status', status, invalidated_reason from public.editions;
select 'review stale', stale from public.reviews;
select 'unrelated target (expect 0)', public.invalidate_dependants('10000000-0000-0000-0000-000000000001','chapter_revision','60000000-0000-0000-0000-000000000006','x');
rollback;
