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
async function drain(textModel: TextModel = new SentenceMockTextModel()) {
  for (let i = 0; i < 20; i++) {
    if (
      !(await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel,
        sql: h.workerSql,
        store: h.store,
        handlers,
        workerId: 'w-m6',
        leaseSeconds: 30,
        log: () => {},
      }))
    )
      return;
  }
}

let organiser: TestUser, asha: TestUser, editor: TestUser, editor2: TestUser;
beforeAll(async () => {
  [organiser, asha, editor, editor2] = await Promise.all([h.user(), h.user(), h.user(), h.user()]);
});

/** A book with an approved outline: chapter 1 has two facts (one a quote), chapter 2 one fact. */
async function approvedBook(credits = 5) {
  const pid = (await organiser.call('POST', '/v1/projects', newBook('Chapters'))).body!
    .id as string;
  const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
    email: asha.email,
  });
  await asha.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  for (const u of [editor, editor2])
    await h.sql`insert into public.project_members (project_id, user_id, role) values (${pid}, ${u.id}, 'editor')`;
  await h.sql`update public.projects set status = 'OUTLINE_APPROVED', generation_credits = ${credits} where id = ${pid}`;
  const [meera] = await h.sql<
    { id: string }[]
  >`insert into public.people (project_id, display_name, linked_user_id) values (${pid}, 'Meera', ${asha.id}) returning id`;
  const claim = async (statement: string, type = 'event', quote: string | null = null) =>
    (
      await h.sql<
        { id: string }[]
      >`insert into public.claims (project_id, statement, type, status, quote_text, date_text) values (${pid}, ${statement}, ${type}, 'approved', ${quote}, 'August 2019') returning id`
    )[0]!.id;
  const c1 = await claim('Meera came to the hostel room to borrow a kettle in August 2019.');
  const c2 = await claim(
    'Arjun remembers Meera asking for tea.',
    'quote',
    'I need tea or I will fail this exam',
  );
  const c3 = await claim('They cooked maggi at midnight.');
  await h.sql`insert into public.claim_people (claim_id, person_id) values (${c1}, ${meera!.id})`;
  const [o] = await h.sql<
    { id: string }[]
  >`insert into public.outlines (project_id, version, status, approved_by, approved_at) values (${pid}, 1, 'approved', ${organiser.id}, now()) returning id`;
  const ep = async (position: number, title: string, claims: string[]) => {
    const [e] = await h.sql<
      { id: string }[]
    >`insert into public.episodes (outline_id, project_id, position, title) values (${o!.id}, ${pid}, ${position}, ${title}) returning id`;
    for (const [i, id] of claims.entries())
      await h.sql`insert into public.episode_items (episode_id, item_type, item_id, position) values (${e!.id}, 'claim', ${id}, ${i})`;
    return e!.id;
  };
  const e1 = await ep(1, 'The kettle', [c1, c2]);
  const e2 = await ep(2, 'Midnight maggi', [c3]);
  return { pid, e1, e2, c1, c2, c3 };
}

const revisions = (eid: string) =>
  h.sql`select id, version, status, passages, check_results, prompt_version from public.chapter_revisions where episode_id = ${eid} order by version`;
const credits = async (pid: string) =>
  (await h.sql`select generation_credits from public.projects where id = ${pid}`)[0]!
    .generation_credits as number;

describe('drafting', () => {
  it('drafts from the chapter’s approved facts, reserves a credit, and runs the check', async () => {
    const { pid, e1, c1, c2 } = await approvedBook();
    expect((await asha.call('POST', `/v1/projects/${pid}/chapters/${e1}/draft`, {})).status).toBe(
      403,
    );
    expect((await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/draft`, {})).status).toBe(
      202,
    );
    expect(await credits(pid)).toBe(4);
    await drain();
    const [r] = await revisions(e1);
    expect(r).toMatchObject({ version: 1, status: 'draft', prompt_version: 'chapter-draft.v2' });
    expect(r!.passages.flatMap((p: { claimIds: string[] }) => p.claimIds)).toEqual([c1, c2]);
    expect(r!.check_results).toMatchObject({ modelChecked: true, highCount: 0 });
  });

  it('a draft linking another chapter’s fact is rejected (server-side), and the credit is refunded', async () => {
    const { pid, e1, c3 } = await approvedBook();
    await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/draft`, {});
    const bad = JSON.stringify({
      title: 'x',
      passages: [{ id: 'p1', text: 'They cooked maggi at midnight.', claimIds: [c3] }],
    });
    await drain(
      new MockTextModel((req) =>
        req.promptId.startsWith('chapter-draft') ? bad : '{"issues":[]}',
      ),
    );
    expect(await revisions(e1)).toEqual([]);
    expect(await credits(pid)).toBe(5);
  });

  it('the draft input says who told each fact and carries both accounts for both-perspectives facts', async () => {
    const { pid, e1, c1 } = await approvedBook();
    const cid = randomUUID();
    await h.sql`insert into public.contributions (id, project_id, author_id, visibility, submitted_at) values (${cid}, ${pid}, ${asha.id}, 'submitted', now())`;
    await h.sql`update public.claims set resolution = 'both_perspectives' where id = ${c1}`;
    await h.sql`insert into public.claim_sources (claim_id, contribution_id, excerpt, account) values
      (${c1}, ${cid}, 'it was August', ${h.sql.json({ dateText: 'August 2019' })}),
      (${c1}, ${cid}, 'it was September', ${h.sql.json({ dateText: 'September 2019' })})`;
    let seen: {
      claims: { id: string; reportedBy: string[]; accounts?: { by: string; dateText: string }[] }[];
      maxWords: number;
    } | null = null;
    await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/draft`, {});
    await drain(
      new MockTextModel((req) => {
        if (!req.promptId.startsWith('chapter-draft')) return '{"issues":[]}';
        seen = JSON.parse(req.user);
        return JSON.stringify({
          title: 'x',
          passages: [{ id: 'p1', text: 'Meera borrowed a kettle.', claimIds: [c1] }],
        });
      }),
    );
    const claim = seen!.claims.find((c) => c.id === c1)!;
    expect(claim.reportedBy).toEqual([asha.email]);
    expect(claim.accounts!.map((a) => a.dateText)).toEqual(['August 2019', 'September 2019']);
    expect(seen!.maxWords).toBe(400);
  });

  it('no credits left: drafting is refused with a clear message', async () => {
    const { pid, e1 } = await approvedBook(0);
    const r = await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/draft`, {});
    expect(r).toMatchObject({ status: 422, body: { error: { code: 'no_credits' } } });
  });
});

describe('editor revisions and checks', () => {
  it('flags an inserted fictional detail ("It was raining") and blocks review until fixed', async () => {
    const { pid, e1, c1 } = await approvedBook();
    const save = await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions`, {
      baseVersion: 0,
      title: 'The kettle',
      passages: [
        {
          id: 'p1',
          text: 'It was raining when Meera came to the hostel room to borrow a kettle.',
          claimIds: [c1],
        },
      ],
    });
    expect(save.status).toBe(201);
    expect(save.body!.check.issues).toContainEqual(
      expect.objectContaining({
        rule: 'banned_word',
        severity: 'high',
        unsupported: '"raining" needs a fact that says it.',
      }),
    );
    const pending = await editor.call(
      'POST',
      `/v1/projects/${pid}/chapters/${e1}/revisions/${save.body!.id}/status`,
      { to: 'in_review', version: 1 },
    );
    expect(pending.body!.error.code).toBe('check_pending');
    await drain();
    const blocked = await editor.call(
      'POST',
      `/v1/projects/${pid}/chapters/${e1}/revisions/${save.body!.id}/status`,
      { to: 'in_review', version: 1 },
    );
    expect(blocked).toMatchObject({ status: 422, body: { error: { code: 'check_blocks' } } });

    const fixed = await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions`, {
      baseVersion: 1,
      title: 'The kettle',
      passages: [
        {
          id: 'p1',
          text: 'Meera came to the hostel room to borrow a kettle in August 2019.',
          claimIds: [c1],
        },
      ],
    });
    expect(fixed.body!.check.highCount).toBe(0);
    await drain();
    expect(
      (
        await editor.call(
          'POST',
          `/v1/projects/${pid}/chapters/${e1}/revisions/${fixed.body!.id}/status`,
          { to: 'in_review', version: 2 },
        )
      ).status,
    ).toBe(200);
  });

  it('every saved passage must link to approved facts of its own chapter', async () => {
    const { pid, e1, c3 } = await approvedBook();
    const r = await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions`, {
      baseVersion: 0,
      title: 't',
      passages: [{ id: 'p1', text: 'They cooked maggi at midnight.', claimIds: [c3] }],
    });
    expect(r).toMatchObject({ status: 422, body: { error: { code: 'unlinked_passage' } } });
    const none = await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions`, {
      baseVersion: 0,
      title: 't',
      passages: [{ id: 'p1', text: 'Something.', claimIds: [] }],
    });
    expect(none.status).toBe(422);
  });

  it('two editors saving from the same base: the second gets 409 with the latest text to reconcile', async () => {
    const { pid, e1, c1 } = await approvedBook();
    const body = (text: string) => ({
      baseVersion: 0,
      title: 'The kettle',
      passages: [{ id: 'p1', text, claimIds: [c1] }],
    });
    expect(
      (
        await editor.call(
          'POST',
          `/v1/projects/${pid}/chapters/${e1}/revisions`,
          body('Meera came to borrow a kettle.'),
        )
      ).status,
    ).toBe(201);
    const second = await editor2.call(
      'POST',
      `/v1/projects/${pid}/chapters/${e1}/revisions`,
      body('Meera borrowed a kettle.'),
    );
    expect(second.status).toBe(409);
    expect(second.body!.error.details.current).toMatchObject({
      version: 1,
      passages: [{ text: 'Meera came to borrow a kettle.' }],
    });
  });
});

describe('contributor review', () => {
  it('a sensitive objection blocks approval and shows as a blocker until resolved; a new revision makes reviews stale', async () => {
    const { pid, e1, c1 } = await approvedBook();
    const save = await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions`, {
      baseVersion: 0,
      title: 'The kettle',
      passages: [{ id: 'p1', text: 'Meera came to borrow a kettle.', claimIds: [c1] }],
    });
    const rid = save.body!.id;
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/reviews`, {
          targetType: 'chapter_revision',
          targetId: rid,
          targetVersion: 1,
          decision: 'approved',
        })
      ).body!.error.code,
    ).toBe('not_in_review');
    await drain();
    await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions/${rid}/status`, {
      to: 'in_review',
      version: 1,
    });
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/reviews`, {
          targetType: 'chapter_revision',
          targetId: rid,
          targetVersion: 1,
          decision: 'objected',
        })
      ).status,
    ).toBe(400);
    const obj = await asha.call('POST', `/v1/projects/${pid}/reviews`, {
      targetType: 'chapter_revision',
      targetId: rid,
      targetVersion: 1,
      decision: 'objected',
      reason: 'Please leave out the hostel name.',
      sensitive: true,
    });
    expect(obj.status).toBe(201);
    expect(
      (
        await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions/${rid}/status`, {
          to: 'approved',
          version: 1,
        })
      ).body!.error.code,
    ).toBe('open_objection');
    const blockers = await organiser.call('GET', `/v1/projects/${pid}/blockers`);
    expect(blockers.body!.blockers).toEqual([
      expect.objectContaining({ kind: 'sensitive_objection', revisionId: rid }),
    ]);
    expect(
      (await asha.call('POST', `/v1/projects/${pid}/reviews/${obj.body!.id}/resolve`, {})).status,
    ).toBe(403);
    expect(
      (await editor.call('POST', `/v1/projects/${pid}/reviews/${obj.body!.id}/resolve`, {})).status,
    ).toBe(200);
    expect(
      (
        await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions/${rid}/status`, {
          to: 'approved',
          version: 1,
        })
      ).status,
    ).toBe(200);

    await asha.call('POST', `/v1/projects/${pid}/comments`, {
      targetType: 'chapter_revision',
      targetId: rid,
      body: 'Lovely, thank you.',
    });
    expect(
      (await organiser.client.from('comments').select('body').eq('target_id', rid)).data,
    ).toEqual([{ body: 'Lovely, thank you.' }]);
    const approve = await asha.call('POST', `/v1/projects/${pid}/reviews`, {
      targetType: 'chapter_revision',
      targetId: rid,
      targetVersion: 1,
      decision: 'approved',
    });
    expect(approve.body!.error.code).toBe('not_in_review'); // approved chapters are closed for review
    await editor.call('POST', `/v1/projects/${pid}/chapters/${e1}/revisions`, {
      baseVersion: 1,
      title: 'The kettle',
      passages: [{ id: 'p1', text: 'Meera borrowed a kettle.', claimIds: [c1] }],
    });
    const stale = await h.sql`select stale from public.reviews where target_id = ${rid}`;
    expect(stale.every((r) => r.stale)).toBe(true);
  });

  it('outsiders get 404 on chapter routes', async () => {
    const { pid, e1 } = await approvedBook();
    const outsider = await h.user();
    expect(
      (await outsider.call('POST', `/v1/projects/${pid}/chapters/${e1}/draft`, {})).status,
    ).toBe(404);
    expect((await outsider.call('GET', `/v1/projects/${pid}/blockers`)).status).toBe(404);
    expect(
      (
        await outsider.call('POST', `/v1/projects/${pid}/comments`, {
          targetType: 'chapter_revision',
          targetId: randomUUID(),
          body: 'x',
        })
      ).status,
    ).toBe(404);
  });
});
