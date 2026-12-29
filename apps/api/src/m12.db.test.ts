import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createQueue } from '../../worker/src/queue';
import { handlers } from '../../worker/src/handlers';
import { runMedia } from '../../worker/src/media/exec';
import { runOnce } from '../../worker/src/runner';
import { sweep } from '../../worker/src/sweep';
import { MockTextModel, MockTranscriber } from '@storybook/shared';
import { createApp } from './app';
import { createHarness, newBook, type TestUser } from './test/harness';

// M12: each security layer, tested against real local Supabase and the real least-privilege logins.
const h = createHarness();
afterAll(() => h.close());
const queue = createQueue(h.workerSql);
const work = async (extra: { aiDailyCapMicros?: number; log?: (l: string) => void } = {}) => {
  while (
    await runOnce({
      queue,
      sql: h.workerSql,
      store: h.store,
      transcriber: new MockTranscriber(),
      textModel: new MockTextModel(),
      handlers,
      workerId: 'w-m12',
      leaseSeconds: 60,
      log: (l) => h.logs.push(l),
      ...extra,
    })
  );
};

let owner: TestUser;
let pid: string;
beforeAll(async () => {
  owner = await h.user();
  pid = (await owner.call('POST', '/v1/projects', newBook('Security book'))).body!.id;
});

describe('staff need a second factor', () => {
  it('a staff account with only an emailed code gets nothing, from the API or from Supabase directly', async () => {
    const s = await h.user({ staff: true, mfa: false });
    for (const path of [`/v1/projects/${pid}/blockers`, `/v1/projects/${randomUUID()}/blockers`]) {
      const r = await s.call('GET', path);
      expect([r.status, r.body!.error.code]).toEqual([403, 'mfa_required']);
    }
    const prod = await s.call('GET', `/v1/production/units/${randomUUID()}`);
    expect(prod.body!.error.code).toBe('mfa_required');
    const { data } = await s.client.from('projects').select('id').eq('id', pid);
    expect(data).toEqual([]);
    const audit = await s.client.from('audit_events').select('id').limit(1);
    expect(audit.data).toEqual([]);
  });

  it('the same account sees books once the authenticator code is confirmed, and the session is recorded', async () => {
    const s = await h.user({ staff: true });
    expect((await s.call('GET', `/v1/projects/${pid}/blockers`)).status).toBe(200);
    await s.call('GET', `/v1/projects/${pid}/blockers`);
    const { data } = await s.client.from('projects').select('id').eq('id', pid);
    expect(data).toHaveLength(1);
    const seen = await h.sql`
      select 1 from public.audit_events where actor_id = ${s.id} and action = 'security.staff_signed_in'`;
    expect(seen).toHaveLength(1);
  });

  it('nobody becomes staff before they have an authenticator', async () => {
    const u = await h.user();
    await expect(
      h.sql`update public.profiles set is_staff = true where id = ${u.id}`,
    ).rejects.toThrow(/staff_needs_authenticator/);
  });
});

describe('API edge', () => {
  it('refuses oversized bodies with 413', async () => {
    const r = await owner.call('POST', '/v1/projects', { title: 'x'.repeat(300_000) });
    expect([r.status, r.body!.error.code]).toEqual([413, 'too_large']);
  });

  it('sends security headers and never lets private answers be cached', async () => {
    const res = await h.app.request(`/v1/projects/${pid}/blockers`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('limits hold across two API instances', async () => {
    const u = await h.user();
    const second = createApp(h.deps);
    const claim = (app: typeof h.app) =>
      app.request('/v1/invitations/claim', {
        method: 'POST',
        headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wrong' }),
      });
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await claim(i % 2 ? second : h.app)).status);
    expect(codes).toEqual([...Array<number>(10).fill(404), 429, 429]);
  });

  it('limits changes per network address, read only from the configured header', async () => {
    const app = createApp({ ...h.deps, clientIpHeader: 'x-test-ip' });
    const ip = randomUUID();
    const post = () =>
      app.request('/v1/projects', { method: 'POST', headers: { 'x-test-ip': ip } });
    const codes = (await Promise.all(Array.from({ length: 610 }, post))).map((r) => r.status);
    expect(codes.filter((x) => x === 429)).toHaveLength(10);
    const other = await app.request('/v1/projects', {
      method: 'POST',
      headers: { 'x-test-ip': randomUUID(), 'x-forwarded-for': ip },
    });
    expect(other.status).toBe(401);
  });

  it('twenty refusals in a row raise one alert', async () => {
    const u = await h.user();
    for (let i = 0; i < 25; i++) await u.call('GET', `/v1/projects/${randomUUID()}/blockers`);
    const rows = await h.sql`
      select 1 from public.audit_events where actor_id = ${u.id} and action = 'security.repeated_denials'`;
    expect(rows).toHaveLength(1);
    expect(h.logs.some((l) => l.includes(`SECURITY_ALERT repeated_denials user=${u.id}`))).toBe(
      true,
    );
  });
});

describe('database logins', () => {
  const denied = /permission denied|must be owner/;
  it('the API login cannot change the schema, make staff, or touch audit rows and limits', async () => {
    const api = h.deps.sql;
    await expect(api`alter table public.projects add column hacked text`).rejects.toThrow(denied);
    await expect(api`create table public.hacked (id int)`).rejects.toThrow(denied);
    await expect(api`update public.profiles set is_staff = true`).rejects.toThrow(denied);
    await expect(api`update public.audit_events set action = 'x'`).rejects.toThrow(denied);
    await expect(api`delete from public.audit_events`).rejects.toThrow(denied);
    await expect(api`delete from public.projects`).rejects.toThrow(denied);
    await expect(api`delete from public.rate_limits`).rejects.toThrow(denied);
    await expect(api`select email from auth.users`).rejects.toThrow(denied);
    await expect(h.workerSql`update public.orders set payment_status = 'paid'`).rejects.toThrow(
      denied,
    );
  });

  it('audit rows cannot be changed or removed even by the owner login', async () => {
    await expect(
      h.sql`update public.audit_events set action = 'x' where project_id = ${pid}`,
    ).rejects.toThrow(/append-only/);
    await expect(h.sql`delete from public.audit_events where project_id = ${pid}`).rejects.toThrow(
      /append-only/,
    );
    await expect(h.sql`truncate public.audit_events`).rejects.toThrow(/append-only/);
  });

  it('browser roles hold no write rights on any table', async () => {
    const rows = await h.sql`
      select table_name, grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon', 'authenticated')
         and (grantee = 'anon' or privilege_type <> 'SELECT')`;
    expect(rows).toEqual([]);
  });
});

describe('removing data', () => {
  const file = async (project: string, status: string, age = '0 days') => {
    const id = randomUUID();
    const key = `projects/${project}/${id}/original.jpg`;
    await h.store.put(key, new Uint8Array([1, 2, 3]), 'image/jpeg');
    await h.sql`insert into public.assets (id, project_id, uploaded_by, kind, storage_key, mime_type, status, created_at)
      values (${id}, ${project}, ${owner.id}, 'photo', ${key}, 'image/jpeg', ${status}, now() - ${age}::interval)`;
    return { id, key };
  };

  it('sweeps removed, refused and abandoned files out of storage, and nothing else', async () => {
    const gone = [
      await file(pid, 'deleted'),
      await file(pid, 'rejected'),
      await file(pid, 'pending_upload', '3 days'),
    ];
    const kept = [await file(pid, 'ingested', '9 days'), await file(pid, 'pending_upload')];
    await sweep(h.workerSql, queue);
    await work();
    for (const f of gone) expect(await h.store.head(f.key), f.key).toBeNull();
    for (const f of kept) expect(await h.store.head(f.key), f.key).not.toBeNull();
  });

  it('deletes a book with its files only after the grace period, and can be cancelled before', async () => {
    const book = (await owner.call('POST', '/v1/projects', newBook('Old book'))).body!.id;
    const path = `/v1/projects/${book}/deletion`;
    const f = await file(book, 'ingested');
    expect((await owner.call('POST', path, { title: 'Wrong' })).status).toBe(422);
    const outsider = await h.user();
    expect((await outsider.call('POST', path, { title: 'Old book' })).status).toBe(404);

    expect((await owner.call('POST', path, { title: 'Old book' })).status).toBe(202);
    await sweep(h.workerSql, queue);
    await work();
    expect(await h.store.head(f.key)).not.toBeNull();
    expect((await owner.call('DELETE', path)).status).toBe(200);
    expect((await owner.call('DELETE', path)).status).toBe(409);

    await owner.call('POST', path, { title: 'Old book' });
    await h.sql`update public.projects set delete_after = now() - interval '1 minute' where id = ${book}`;
    expect((await owner.call('DELETE', path)).status).toBe(409);
    await sweep(h.workerSql, queue);
    await work();
    expect(await h.store.head(f.key)).toBeNull();
    expect(await h.sql`select 1 from public.projects where id = ${book}`).toHaveLength(0);
    expect(
      await h.sql`select 1 from public.audit_events where target_id = ${book} and action = 'project.deleted'`,
    ).toHaveLength(1);
  });
});

it('FFmpeg refuses a playlist that points at another file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sb-m12-'));
  try {
    const list = join(dir, 'input');
    const run = () => runMedia('ffprobe', ['-v', 'error', '-show_format', list]);
    await writeFile(list, `ffconcat version 1.0\nfile 'secret.wav'\n`);
    await expect(run()).rejects.toThrow(/whitelist|Invalid data/i);
    await writeFile(
      list,
      '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nsecret.wav\n#EXT-X-ENDLIST\n',
    );
    await expect(run()).rejects.toThrow(/whitelist|Invalid data/i);
  } finally {
    await rm(dir, { recursive: true });
  }
});

it('clean-up never makes a person wait: it runs after every other due job', async () => {
  const order: string[] = [];
  const add = (operation: string) =>
    queue.enqueue({ projectId: null, operation, idempotencyKey: randomUUID(), input: {} });
  await add('asset.delete');
  await add('system.ping');
  await work({ log: (l) => void (l.startsWith('claimed') && order.push(l.split(' ')[2]!)) });
  expect(order).toEqual(['system.ping', 'asset.delete']);
});

it('AI jobs wait when a book has spent its daily allowance, without losing an attempt', async () => {
  await h.sql`insert into public.jobs (project_id, operation, idempotency_key, status, cost_micros, finished_at)
    values (${pid}, 'chapter.draft', ${randomUUID()}, 'succeeded', 500, now())`;
  const j = await queue.enqueue({
    projectId: pid,
    operation: 'extract.claims',
    idempotencyKey: randomUUID(),
    input: { contributionId: randomUUID() },
  });
  await work({ aiDailyCapMicros: 500 });
  const [row] = await h.sql<{ status: string; attempts: number; later: boolean }[]>`
    select status, attempts, run_after > now() + interval '30 minutes' as later from public.jobs where id = ${j.id}`;
  expect(row).toEqual({ status: 'queued', attempts: 0, later: true });
});
