import { randomUUID } from 'node:crypto';
import {
  MockTextModel,
  MockTranscriber,
  type TextModel,
  type TextModelRequest,
} from '@storybook/shared';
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
  for (let i = 0; i < 30; i++) {
    const did = await runOnce({
      queue,
      transcriber: new MockTranscriber(),
      textModel,
      sql: h.workerSql,
      store: h.store,
      handlers,
      workerId: 'w-m4',
      leaseSeconds: 30,
      log: () => {},
    });
    if (!did) return;
  }
}

let organiser: TestUser, asha: TestUser, ravi: TestUser, editor: TestUser;

async function setup(title: string) {
  const pid = (await organiser.call('POST', '/v1/projects', newBook(title))).body!.id as string;
  for (const u of [asha, ravi]) {
    const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: u.email });
    await u.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  }
  await h.sql`insert into public.project_members (project_id, user_id, role) values (${pid}, ${editor.id}, 'editor')`;
  const people: Record<string, string> = {};
  for (const name of ['Meera', 'Arjun'])
    people[name] = (
      await organiser.call('POST', `/v1/projects/${pid}/people`, { displayName: name })
    ).body!.id;
  return { pid, people };
}

async function submitted(u: TestUser, pid: string, bodyText: string) {
  const id = randomUUID();
  await u.call('POST', `/v1/projects/${pid}/contributions`, { id, bodyText });
  await u.call('POST', `/v1/projects/${pid}/contributions/${id}/submit`, { version: 1 });
  return id;
}

const claimsOf = (pid: string) =>
  h.sql<
    {
      id: string;
      statement: string;
      status: string;
      date_text: string;
      date_from_metadata_only: boolean;
      version: number;
      feeling_owner_person_id: string | null;
    }[]
  >`
    select id, statement, status, date_text, date_from_metadata_only, version, feeling_owner_person_id from public.claims where project_id = ${pid} order by created_at`;

beforeAll(async () => {
  [organiser, asha, ravi, editor] = await Promise.all([h.user(), h.user(), h.user(), h.user()]);
});

describe('extraction rules in code (MockTextModel fixtures)', () => {
  it('drops a claim whose excerpt is not in its source, unknown ids and unowned feelings; EXIF-only date is unresolved', async () => {
    const { pid, people } = await setup('Fixtures');
    const cid = await submitted(
      asha,
      pid,
      'Meera knocked on my hostel door and asked to borrow my kettle. I was so happy that day.',
    );
    const [photo] = await h.sql<{ id: string }[]>`
      insert into public.assets (project_id, contribution_id, uploaded_by, kind, storage_key, mime_type, status, caption, exif_taken_at)
      values (${pid}, ${cid}, ${asha.id}, 'photo', ${`test/${randomUUID()}`}, 'image/jpeg', 'ingested', 'Trip to Lonavala', '2019-08-14T10:00:00Z') returning id`;
    const fixture = (req: TextModelRequest) => {
      const input = JSON.parse(req.user);
      expect(input.contribution.photos[0].exifDate).toBe('2019-08-14');
      return JSON.stringify({
        claims: [
          {
            statement: 'Meera borrowed the kettle.',
            type: 'event',
            people: [people.Meera],
            sources: [{ contributionId: cid, excerpt: 'asked to borrow my kettle' }],
          },
          {
            statement: 'It was raining.',
            type: 'detail',
            sources: [{ contributionId: cid, excerpt: 'it was raining heavily' }],
          },
          {
            statement: 'Rohan was there.',
            type: 'event',
            people: ['00000000-0000-0000-0000-00000000dead'],
            sources: [{ contributionId: cid, excerpt: 'Meera knocked' }],
          },
          {
            statement: 'Meera felt nervous.',
            type: 'feeling',
            people: [people.Meera],
            feelingOwner: people.Arjun,
            sources: [{ contributionId: cid, excerpt: 'I was so happy that day' }],
          },
          {
            statement: 'The author was happy.',
            type: 'feeling',
            feelingOwner: 'author',
            sources: [{ contributionId: cid, excerpt: 'I was so happy that day' }],
          },
          {
            statement: 'They went to Lonavala.',
            type: 'event',
            date: {
              text: 'August 2019',
              start: '2019-08-01',
              end: '2019-08-31',
              precision: 'month',
              fromMetadataOnly: true,
            },
            sources: [{ assetId: photo!.id, excerpt: 'Trip to Lonavala' }],
          },
          {
            statement: 'They went to Lonavala in August 2019.',
            type: 'event',
            date: {
              text: 'August 2019',
              start: '2019-08-01',
              end: '2019-08-31',
              precision: 'month',
              fromMetadataOnly: false,
            },
            sources: [{ assetId: photo!.id, excerpt: 'Trip to Lonavala' }],
          },
        ],
        newPeopleMentioned: [
          { name: 'Rohan', context: "Meera's roommate" },
          { name: 'meera', context: 'already known' },
        ],
      });
    };
    await editor.call('POST', `/v1/projects/${pid}/extract`, {});
    await drain(new MockTextModel(fixture));

    const claims = await claimsOf(pid);
    expect(claims.map((c) => [c.statement, c.status])).toEqual([
      ['Meera borrowed the kettle.', 'contributor_reported'],
      ['The author was happy.', 'contributor_reported'],
      ['They went to Lonavala.', 'unresolved'],
      ['They went to Lonavala in August 2019.', 'unresolved'], // the model said "not metadata", but no one wrote that date
    ]);
    const [owner] =
      await h.sql`select linked_user_id from public.people where id = ${claims[1]!.feeling_owner_person_id}`;
    expect(owner!.linked_user_id).toBe(asha.id);
    const [job] =
      await h.sql`select output from public.jobs where operation = 'extract.claims' and input->>'contributionId' = ${cid}`;
    expect(job!.output.dropped.map((d: { reason: string }) => d.reason)).toEqual([
      'excerpt not found in its source',
      'person id not in input',
      'feeling without the person who reported it',
    ]);
    const sugg =
      await h.sql`select name, status from public.person_suggestions where project_id = ${pid}`;
    expect(sugg).toEqual([{ name: 'Rohan', status: 'pending' }]);
    // an unresolved (metadata) date cannot be simply approved
    const meta = claims[2]!;
    expect(
      (
        await editor.call('POST', `/v1/projects/${pid}/claims/${meta.id}/approve`, {
          version: meta.version,
        })
      ).status,
    ).toBe(422);
  });

  it('invalid model JSON is retried once with the error, then the job fails permanently', async () => {
    const { pid } = await setup('Bad JSON');
    await submitted(asha, pid, 'Something happened.');
    let calls = 0;
    await editor.call('POST', `/v1/projects/${pid}/extract`, {});
    await drain(
      new MockTextModel((req) => {
        calls++;
        if (calls === 2) expect(req.user).toContain('previous reply was rejected');
        return '{"claims": "nope"}';
      }),
    );
    expect(calls).toBe(2);
    const [job] =
      await h.sql`select status, error from public.jobs where project_id = ${pid} and operation = 'extract.claims'`;
    expect(job).toMatchObject({ status: 'failed' });
    expect(job!.error).toContain('failed validation twice');
  });
});

describe('conflicts, questions and resolution (dev sentence model)', () => {
  it('two memories with conflicting months make one disputed claim and a question to each author', async () => {
    const { pid } = await setup('Conflict');
    await submitted(asha, pid, 'Meera and Arjun met in August 2019 at the hostel.');
    await submitted(ravi, pid, 'Meera and Arjun met in September 2019 at the hostel.');
    await editor.call('POST', `/v1/projects/${pid}/extract`, {});
    await drain(new SentenceMockTextModel());

    const claims = await claimsOf(pid);
    expect(claims).toHaveLength(1);
    expect(claims[0]!.status).toBe('disputed');
    const sources =
      await h.sql`select account->>'dateText' as d from public.claim_sources where claim_id = ${claims[0]!.id} order by 1`;
    expect(sources.map((s) => s.d)).toEqual(['August 2019', 'September 2019']);
    const qs =
      await h.sql`select asked_to, text from public.questions where claim_id = ${claims[0]!.id}`;
    expect(qs.map((q) => q.asked_to).sort()).toEqual([asha.id, ravi.id].sort());
    expect(qs[0]!.text).toContain('Which do you remember');
    expect(qs[0]!.text).toContain('"2019"');

    // each author sees only their own question (RLS); answers only by the person asked
    expect(
      (await asha.client.from('questions').select('id').eq('project_id', pid)).data,
    ).toHaveLength(1);
    const ashaQ = qs.find((q) => q.asked_to === asha.id)!;
    const qid = (
      await h.sql`select id from public.questions where claim_id = ${claims[0]!.id} and asked_to = ${asha.id}`
    )[0]!.id;
    expect(
      (await ravi.call('POST', `/v1/projects/${pid}/questions/${qid}/answer`, { answer: 'x' }))
        .status,
    ).toBe(403);
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/questions/${qid}/answer`, {
          answer: 'I am sure it was August.',
        })
      ).status,
    ).toBe(200);
    expect(ashaQ).toBeTruthy();

    // disputed claims cannot be approved directly; resolving records who and how
    const c = claims[0]!;
    expect(
      (
        await editor.call('POST', `/v1/projects/${pid}/claims/${c.id}/approve`, {
          version: c.version,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/claims/${c.id}/resolve`, {
          resolution: 'both_perspectives',
          version: c.version,
        })
      ).status,
    ).toBe(403);
    const res = await editor.call('POST', `/v1/projects/${pid}/claims/${c.id}/resolve`, {
      resolution: 'approximate',
      dateText: 'late summer 2019',
      note: 'Both agree it was the first term',
      version: c.version,
    });
    expect(res.body).toMatchObject({ status: 'approved' });
    const [after] =
      await h.sql`select resolution, resolved_by, date_text, resolution_note from public.claims where id = ${c.id}`;
    expect(after).toEqual({
      resolution: 'approximate',
      resolved_by: editor.id,
      date_text: 'late summer 2019',
      resolution_note: 'Both agree it was the first term',
    });
    const [open] =
      await h.sql`select count(*)::int as n from public.questions where claim_id = ${c.id} and status = 'open'`;
    expect(open!.n).toBe(0);

    // any later edit invalidates an edition that used the claim
    await h.sql`insert into public.editions (project_id, version, status, theme_id, theme_version, print_spec, snapshot)
      values (${pid}, 1, 'approved', 'classic', 1, '{}', ${h.sql.json({ refs: [{ type: 'claim', id: c.id, version: c.version + 1 }] })})`;
    expect(
      (
        await editor.call('PATCH', `/v1/projects/${pid}/claims/${c.id}`, {
          statement: 'Meera and Arjun met at the hostel.',
          version: c.version + 1,
        })
      ).status,
    ).toBe(200);
    expect(
      (await h.sql`select status from public.editions where project_id = ${pid}`)[0]!.status,
    ).toBe('invalidated');
  });

  it('single_account keeps the chosen account; merge of two authors corroborates; suggestions accepted become people', async () => {
    const { pid } = await setup('Merge');
    await submitted(asha, pid, 'Meera and Arjun met in August 2019 at the hostel.');
    await submitted(ravi, pid, 'Meera and Arjun met in September 2019 at the hostel.');
    await submitted(asha, pid, 'Arjun cooked maggi for Meera in 2020.');
    await submitted(ravi, pid, 'Arjun made Meera maggi noodles in 2020.');
    await editor.call('POST', `/v1/projects/${pid}/extract`, {});
    await drain(new SentenceMockTextModel());
    const claims = await claimsOf(pid);
    const disputed = claims.find((c) => c.status === 'disputed')!;
    const [aug] =
      await h.sql`select id from public.claim_sources where claim_id = ${disputed.id} and account->>'dateText' = 'August 2019'`;
    const r = await editor.call('POST', `/v1/projects/${pid}/claims/${disputed.id}/resolve`, {
      resolution: 'single_account',
      keepSourceId: aug!.id,
      version: disputed.version,
    });
    expect(r.body).toMatchObject({ status: 'approved' });
    expect(
      (await h.sql`select date_text from public.claims where id = ${disputed.id}`)[0]!.date_text,
    ).toBe('August 2019');

    const maggi = claims.filter((c) => c.statement.includes('maggi'));
    expect(maggi).toHaveLength(2); // same year, so not a conflict: stays two until an editor merges
    const m = await editor.call('POST', `/v1/projects/${pid}/claims/${maggi[0]!.id}/merge`, {
      otherClaimId: maggi[1]!.id,
      version: maggi[0]!.version,
    });
    expect(m.body).toMatchObject({ status: 'corroborated' });
    expect(
      (
        await h.sql`select count(*)::int as n from public.claim_sources where claim_id = ${maggi[0]!.id}`
      )[0]!.n,
    ).toBe(2);

    const [s] = await h.sql<
      { id: string }[]
    >`insert into public.person_suggestions (project_id, name, context) values (${pid}, 'Rohan', 'roommate') returning id`;
    expect(
      (await asha.call('POST', `/v1/projects/${pid}/person-suggestions/${s!.id}/accept`, {}))
        .status,
    ).toBe(403);
    const acc = await organiser.call(
      'POST',
      `/v1/projects/${pid}/person-suggestions/${s!.id}/accept`,
      {},
    );
    expect(acc.body!.personId).toBeTruthy();
    expect(
      (await organiser.call('POST', `/v1/projects/${pid}/person-suggestions/${s!.id}/ignore`, {}))
        .status,
    ).toBe(409);
  });

  it('re-extraction replaces untouched claims only; kept-out memories are skipped; outsiders 404', async () => {
    const { pid } = await setup('Rerun');
    const cid = await submitted(asha, pid, 'Meera sang at the fest in 2021. Arjun played drums.');
    const out = randomUUID();
    await ravi.call('POST', `/v1/projects/${pid}/contributions`, {
      id: out,
      bodyText: 'Private thing in 2022.',
      excludeFromBook: true,
    });
    await ravi.call('POST', `/v1/projects/${pid}/contributions/${out}/submit`, { version: 1 });
    await editor.call('POST', `/v1/projects/${pid}/extract`, {});
    await drain(new SentenceMockTextModel());
    let claims = await claimsOf(pid);
    expect(claims.map((c) => c.statement).sort()).toEqual([
      'Arjun played drums.',
      'Meera sang at the fest in 2021.',
    ]);
    // Claims from one extraction share a timestamp, so pick by statement, never by position.
    const sang = claims.find((c) => c.statement === 'Meera sang at the fest in 2021.')!;
    await editor.call('POST', `/v1/projects/${pid}/claims/${sang.id}/approve`, {
      version: sang.version,
    });
    await asha.call('PATCH', `/v1/projects/${pid}/contributions/${cid}`, {
      bodyText: 'Meera sang at the fest in 2021. Arjun played drums. Ravi danced.',
      version: 2,
    });
    await editor.call('POST', `/v1/projects/${pid}/extract`, {});
    await drain(new SentenceMockTextModel());
    claims = await claimsOf(pid);
    const summary = claims.map((c) => `${c.statement} [${c.status}]`).sort();
    // The approved claim is kept as it is; the other three are the new extraction (so the editor can merge the duplicate).
    expect(summary).toEqual([
      'Arjun played drums. [contributor_reported]',
      'Meera sang at the fest in 2021. [approved]',
      'Meera sang at the fest in 2021. [contributor_reported]',
      'Ravi danced. [contributor_reported]',
    ]);

    const outsider = await h.user();
    expect((await outsider.call('POST', `/v1/projects/${pid}/extract`, {})).status).toBe(404);
    expect((await asha.call('POST', `/v1/projects/${pid}/extract`, {})).status).toBe(403);
  });
});
