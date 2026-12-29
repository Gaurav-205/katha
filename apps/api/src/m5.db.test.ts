import { randomUUID } from 'node:crypto';
import { MockTextModel, MockTranscriber, type TextModel } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SentenceMockTextModel } from '../../worker/src/ai/sentence-mock';
import { handlers } from '../../worker/src/handlers';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { createHarness, newBook, tokenFrom, type TestUser } from './test/harness';

const h = createHarness();
afterAll(() => h.close());
const queue = createQueue(h.workerSql);
async function drain(textModel: TextModel) {
  for (let i = 0; i < 20; i++) {
    if (
      !(await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel,
        sql: h.workerSql,
        store: h.store,
        handlers,
        workerId: 'w-m5',
        leaseSeconds: 30,
        log: () => {},
      }))
    )
      return;
  }
}

let organiser: TestUser, asha: TestUser, editor: TestUser;
beforeAll(async () => {
  [organiser, asha, editor] = await Promise.all([h.user(), h.user(), h.user()]);
});

/** A book in FACT_REVIEW with 8 approved facts, 1 unapproved, 2 photos, and a contributor. */
async function bookWithFacts() {
  const pid = (await organiser.call('POST', '/v1/projects', newBook('Outline book'))).body!
    .id as string;
  const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
    email: asha.email,
  });
  await asha.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  await h.sql`insert into public.project_members (project_id, user_id, role) values (${pid}, ${editor.id}, 'editor')`;
  await h.sql`update public.projects set status = 'FACT_REVIEW' where id = ${pid}`;
  const cid = randomUUID();
  await h.sql`insert into public.contributions (id, project_id, author_id, body_text, visibility, submitted_at) values (${cid}, ${pid}, ${asha.id}, 'x', 'submitted', now())`;
  const approved: string[] = [];
  for (let i = 1; i <= 8; i++) {
    const [c] = await h.sql<{ id: string }[]>`
      insert into public.claims (project_id, statement, type, status, date_text, date_start, origin_contribution_id)
      values (${pid}, ${`Fact number ${i} happened.`}, 'event', 'approved', ${`200${i}`}, ${`200${i}-01-01`}, ${cid}) returning id`;
    approved.push(c!.id);
  }
  const [pending] = await h.sql<
    { id: string }[]
  >`insert into public.claims (project_id, statement, type) values (${pid}, 'Not approved yet.', 'event') returning id`;
  const photos: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [a] = await h.sql<{ id: string }[]>`
      insert into public.assets (project_id, contribution_id, uploaded_by, kind, storage_key, mime_type, status)
      values (${pid}, ${cid}, ${asha.id}, 'photo', ${`test/${randomUUID()}`}, 'image/jpeg', 'ingested') returning id`;
    photos.push(a!.id);
  }
  return { pid, approved, pending: pending!.id, photos };
}

const ep = (title: string, claimIds: string[], photoAssetIds: string[] = []) => ({
  title,
  summary: '',
  claimIds,
  peopleIds: [],
  photoAssetIds,
  audioSegmentIds: [],
});
const outlines = (pid: string) =>
  h.sql`select id, version, status from public.outlines where project_id = ${pid} order by version`;

describe('outline proposal', () => {
  it('proposes six chapters from approved facts only', async () => {
    const { pid, approved, pending } = await bookWithFacts();
    expect((await asha.call('POST', `/v1/projects/${pid}/outline/propose`, {})).status).toBe(403);
    expect((await organiser.call('POST', `/v1/projects/${pid}/outline/propose`, {})).status).toBe(
      202,
    );
    await drain(new SentenceMockTextModel());
    const [o] = await outlines(pid);
    expect(o).toMatchObject({ version: 1, status: 'draft' });
    const items =
      await h.sql`select e.position, i.item_id from public.episodes e join public.episode_items i on i.episode_id = e.id
      where e.outline_id = ${o!.id} and i.item_type = 'claim' order by e.position, i.position`;
    expect(new Set(items.map((r) => r.item_id))).toEqual(new Set(approved));
    expect(items.map((r) => r.item_id)).not.toContain(pending);
    expect(
      (await h.sql`select count(*)::int as n from public.episodes where outline_id = ${o!.id}`)[0]!
        .n,
    ).toBe(6);
  });

  it('a proposal using an unapproved or unknown fact is retried, then rejected: nothing saved', async () => {
    const { pid, approved, pending } = await bookWithFacts();
    const bad = {
      episodes: Array.from({ length: 6 }, (_, i) => ({
        position: i + 1,
        title: `C${i}`,
        claimIds:
          i === 0
            ? [approved[0], pending]
            : i === 1
              ? ['00000000-0000-0000-0000-000000000bad']
              : [],
      })),
    };
    let calls = 0;
    await organiser.call('POST', `/v1/projects/${pid}/outline/propose`, {});
    await drain(
      new MockTextModel(() => {
        calls++;
        return JSON.stringify(bad);
      }),
    );
    expect(calls).toBe(2);
    expect(await outlines(pid)).toEqual([]);
    const [job] =
      await h.sql`select status, error from public.jobs where project_id = ${pid} and operation = 'outline.propose'`;
    expect(job!.status).toBe('failed');
    expect(job!.error).toContain('not approved yet');
  });
});

describe('editing and approval', () => {
  it('saves are checked, versioned, and approval is tied to one version', async () => {
    const { pid, approved, pending, photos } = await bookWithFacts();
    const six = (claims: string[][]) =>
      claims.map((c, i) => ep(`Chapter ${i + 1}`, c, i < 2 ? [photos[i]!] : []));
    const good = six([
      [approved[0]!, approved[1]!],
      [approved[2]!],
      [approved[3]!],
      [approved[4]!],
      [approved[5]!],
      [approved[6]!, approved[7]!],
    ]);

    const unapproved = await organiser.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 0,
      episodes: six([[pending], [], [], [], [], []]),
    });
    expect(unapproved).toMatchObject({ status: 422, body: { error: { code: 'outline_invalid' } } });
    const unknown = await organiser.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 0,
      episodes: six([[randomUUID()], [], [], [], [], []]),
    });
    expect(unknown.status).toBe(422);
    const five = await organiser.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 0,
      episodes: good.slice(0, 5),
    });
    expect(five.body!.error.message).toBe('The book needs exactly 6 chapters (this has 5).');
    expect(await outlines(pid)).toEqual([]);

    const v1 = await organiser.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 0,
      episodes: good,
      gaps: [{ question: 'How did the others join?', askPersonIds: [] }],
    });
    expect(v1.body).toMatchObject({ version: 1, needsApproval: true });
    expect(v1.body!.gaps).toContain('Chapter 3 has no photo yet.');
    expect(
      (
        await h.sql`select count(*)::int as n from public.questions where project_id = ${pid} and text = 'How did the others join?'`
      )[0]!.n,
    ).toBe(1);
    expect(
      (await editor.call('PUT', `/v1/projects/${pid}/outline`, { baseVersion: 0, episodes: good }))
        .status,
    ).toBe(409);
    expect(
      (await asha.call('PUT', `/v1/projects/${pid}/outline`, { baseVersion: 1, episodes: good }))
        .status,
    ).toBe(403);

    expect(
      (
        await editor.call('POST', `/v1/projects/${pid}/outlines/${v1.body!.id}/approve`, {
          version: 1,
        })
      ).status,
    ).toBe(403);
    const ok = await organiser.call('POST', `/v1/projects/${pid}/outlines/${v1.body!.id}/approve`, {
      version: 1,
    });
    expect(ok.body).toMatchObject({ status: 'approved', version: 1 });
    const [p] = await h.sql`select status from public.projects where id = ${pid}`;
    expect(p!.status).toBe('OUTLINE_APPROVED');
    const [ap] = await h.sql`select approved_by from public.outlines where id = ${v1.body!.id}`;
    expect(ap!.approved_by).toBe(organiser.id);

    // editing after approval creates a new version that needs approval again, and invalidates what used v1
    await h.sql`insert into public.editions (project_id, version, status, theme_id, theme_version, print_spec, snapshot)
      values (${pid}, 1, 'approved', 'classic', 1, '{}', ${h.sql.json({ refs: [{ type: 'outline', id: v1.body!.id, version: 1 }] })})`;
    const renamed = good.map((e, i) => (i === 0 ? { ...e, title: 'How we met' } : e));
    const v2 = await editor.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 1,
      episodes: renamed,
    });
    expect(v2.body).toMatchObject({ version: 2, needsApproval: true });
    expect((await outlines(pid)).map((o) => [o.version, o.status])).toEqual([
      [1, 'approved'],
      [2, 'draft'],
    ]);
    expect(
      (await h.sql`select status from public.editions where project_id = ${pid}`)[0]!.status,
    ).toBe('invalidated');
    expect(
      (
        await organiser.call('POST', `/v1/projects/${pid}/outlines/${v1.body!.id}/approve`, {
          version: 1,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await organiser.call('POST', `/v1/projects/${pid}/outlines/${v2.body!.id}/approve`, {
          version: 2,
        })
      ).status,
    ).toBe(200);
    expect((await outlines(pid)).map((o) => o.status)).toEqual(['superseded', 'approved']);
  });

  it('approval re-checks facts: a fact unapproved since saving blocks approval', async () => {
    const { pid, approved } = await bookWithFacts();
    const eps = Array.from({ length: 6 }, (_, i) => ep(`C${i}`, [approved[i]!]));
    const v1 = await organiser.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 0,
      episodes: eps,
    });
    await h.sql`update public.claims set status = 'disputed' where id = ${approved[0]!}`;
    const r = await organiser.call('POST', `/v1/projects/${pid}/outlines/${v1.body!.id}/approve`, {
      version: 1,
    });
    expect(r).toMatchObject({ status: 422, body: { error: { code: 'outline_invalid' } } });
  });

  it('RLS: members read the outline; outsiders see nothing and get 404', async () => {
    const { pid, approved } = await bookWithFacts();
    const v1 = await organiser.call('PUT', `/v1/projects/${pid}/outline`, {
      baseVersion: 0,
      episodes: Array.from({ length: 6 }, (_, i) => ep(`C${i}`, [approved[i]!])),
    });
    expect(
      (await asha.client.from('episodes').select('id').eq('outline_id', v1.body!.id)).data,
    ).toHaveLength(6);
    const outsider = await h.user();
    expect(
      (await outsider.client.from('episodes').select('id').eq('outline_id', v1.body!.id)).data,
    ).toEqual([]);
    expect(
      (
        await outsider.call('POST', `/v1/projects/${pid}/outlines/${v1.body!.id}/approve`, {
          version: 1,
        })
      ).status,
    ).toBe(404);
  });
});
