import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness } from './test/harness';

// M11 security review: checks across EVERY table in the public schema, against a database full of other tests' data.
const h = createHarness();
const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
afterAll(async () => {
  await sql.end();
  await h.close();
});

const tables = async () =>
  await sql<{ name: string; rls: boolean }[]>`
    select c.relname as name, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' order by 1`;

describe('row level security everywhere', () => {
  it('every public table has RLS enabled', async () => {
    const t = await tables();
    expect(t.length).toBeGreaterThan(25);
    expect(t.filter((x) => !x.rls).map((x) => x.name)).toEqual([]);
  });

  it('no table lets the browser roles write (no insert/update/delete policies, no write grants used)', async () => {
    const writes =
      await sql`select tablename, policyname, cmd from pg_policies where schemaname = 'public' and cmd <> 'SELECT'`;
    expect(writes).toEqual([]);
  });

  it('a signed-in outsider sees nothing in any table except their own profile', async () => {
    const outsider = await h.user();
    const visible: Record<string, number> = {};
    for (const { name } of await tables()) {
      const { data, error } = await outsider.client
        .from(name)
        .select('*', { count: 'exact', head: false })
        .limit(5);
      if (error) continue; // tables not exposed through the API are invisible anyway
      if (data.length) visible[name] = data.length;
    }
    expect(visible).toEqual({ profiles: 1 });
  });

  it('anonymous visitors see nothing at all', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const anon = createClient(
      process.env.SUPABASE_URL!,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false } },
    );
    for (const { name } of await tables()) {
      const { data } = await anon.from(name).select('*').limit(1);
      expect(data ?? [], name).toEqual([]);
    }
  });

  it('queue and invalidation functions cannot be called from the browser', async () => {
    const outsider = await h.user();
    for (const fn of [
      'enqueue_job',
      'claim_next_job',
      'complete_job',
      'fail_job',
      'invalidate_dependants',
      'fail_exhausted_jobs',
    ]) {
      const { error } = await outsider.client.rpc(fn, {});
      expect(error, fn).not.toBeNull();
    }
  });
});

describe('logs and limits', () => {
  it('API logs never contain presigned URLs, tokens or invite links', async () => {
    const u = await h.user();
    const pid = (await u.call('POST', '/v1/projects', { title: 'Logs', termsAccepted: true })).body!
      .id;
    const inv = await u.call('POST', `/v1/projects/${pid}/invitations`, {
      email: 'log-check@storybook.test',
    });
    expect(inv.body!.link).toContain('#');
    await u.call('POST', `/v1/projects/${pid}/transition`, { to: 'COLLECTING', version: 2 });
    const cid = '11111111-1111-4111-8111-111111111111'.replace(/1/g, () =>
      Math.floor(Math.random() * 10).toString(),
    );
    await u.call('POST', `/v1/projects/${pid}/contributions`, { id: cid });
    const up = await u.call('POST', `/v1/projects/${pid}/uploads`, {
      contributionId: cid,
      kind: 'photo',
      mimeType: 'image/jpeg',
      byteSize: 10,
    });
    expect(up.body!.upload.url).toContain('X-Amz-Signature');
    expect(h.logs.length).toBeGreaterThan(3);
    for (const l of h.logs) {
      expect(l).not.toMatch(/X-Amz-Signature|Bearer |eyJ|invite#|log-check@/);
    }
  });

  it('upload requests are rate limited per person', async () => {
    const u = await h.user();
    const pid = (await u.call('POST', '/v1/projects', { title: 'Rate', termsAccepted: true })).body!
      .id;
    let last = 0;
    for (let i = 0; i < 61; i++)
      last = (
        await u.call('POST', `/v1/projects/${pid}/uploads`, {
          contributionId: '00000000-0000-0000-0000-000000000000',
          kind: 'photo',
          mimeType: 'image/jpeg',
          byteSize: 10,
        })
      ).status;
    expect(last).toBe(429);
  });
});
