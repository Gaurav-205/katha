import { randomUUID } from 'node:crypto';
import { MockTextModel, MockTranscriber, type ExtractClaimsInput } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { createHarness, tokenFrom, type TestUser } from './test/harness';

// M15: staff import a call transcript; each member gets their own words as private drafts.
const h = createHarness();
afterAll(() => h.close());

const SECRET = 'nobody else should read this line';
const transcript = `Meera S: We met in August 2019.
Arjun: I was scared of the ragging. ${SECRET}.
Guest: I am only visiting.

Somebody said this without a name.

Meera S: The kettle was mine.`;

let owner: TestUser, arjun: TestUser, staff: TestUser, outsider: TestUser;
beforeAll(async () => {
  [owner, arjun, staff, outsider] = await Promise.all([
    h.user(),
    h.user(),
    h.user({ staff: true }),
    h.user(),
  ]);
});

async function bookWithCall() {
  const pid = randomUUID();
  const r = await owner.call('POST', '/v1/requests', {
    id: pid,
    title: 'Call book',
    styleInterest: 'classic',
    friendEmails: [arjun.email],
    preferredTimes: 'Any evening',
    timeZone: 'Asia/Kolkata',
    termsAccepted: true,
  });
  await arjun.call('POST', '/v1/invitations/claim', {
    token: tokenFrom(r.body!.invitations[0].link),
  });
  const [call] = await h.sql`select id from public.call_sessions where project_id = ${pid}`;
  return { pid, callId: call!.id as string, path: `/v1/projects/${pid}/calls/${call!.id}/import` };
}
const body = (over: Record<string, unknown> = {}) => ({
  transcript,
  speakers: [
    { name: 'Meera S', userId: owner.id },
    { name: 'Arjun', userId: arjun.id },
    { name: 'Guest', userId: null },
  ],
  consentConfirmed: true,
  version: 1,
  ...over,
});
const drafts = (pid: string) =>
  h.sql`select author_id, title, body_text, visibility, source_part from public.contributions
         where project_id = ${pid} order by author_id, source_part`;

describe('importing a call', () => {
  it('gives each person only their own words, as drafts only they can see', async () => {
    const { pid, callId, path } = await bookWithCall();
    const r = await staff.call('POST', path, body());
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toContain('kettle');

    const rows = await drafts(pid);
    expect(rows).toHaveLength(2);
    const of = (u: TestUser) => rows.find((d) => d.author_id === u.id)!;
    expect(of(owner)).toMatchObject({
      title: 'Our call',
      body_text: 'We met in August 2019.\n\nThe kettle was mine.',
      visibility: 'private_draft',
    });
    expect(of(arjun).body_text).toBe(`I was scared of the ragging. ${SECRET}.`);
    const all = rows.map((d) => d.body_text).join();
    expect(all).not.toContain('visiting');
    expect(all).not.toContain('without a name');

    // The organiser and staff cannot read Arjun's draft; Arjun can.
    const read = async (u: TestUser) =>
      (await u.client.from('contributions').select('author_id').eq('project_id', pid)).data;
    expect(await read(arjun)).toEqual([{ author_id: arjun.id }]);
    expect(await read(owner)).toEqual([{ author_id: owner.id }]);
    expect(await read(staff)).toEqual([]);
    expect(await read(outsider)).toEqual([]);

    // Who confirmed consent is on record; what people said is in no log and no audit row.
    const [call] = await h.sql`select * from public.call_sessions where id = ${callId}`;
    expect(call).toMatchObject({ status: 'done', recording_consent_by: staff.id, version: 2 });
    expect(call!.recording_consent_at).toBeTruthy();
    const [event] = await h.sql`
      select detail from public.audit_events where target_id = ${callId} and action = 'call.imported'`;
    expect(event!.detail).toEqual({
      consentConfirmed: true,
      members: 2,
      drafts: 2,
      skippedSpeakers: 1,
      unnamedLines: 1,
    });
    expect(h.logs.join('\n')).not.toContain(SECRET);
  });

  it('the same import twice, even at once, makes one set of drafts', async () => {
    const { pid, path } = await bookWithCall();
    const all = await Promise.all([1, 2, 3].map(() => staff.call('POST', path, body())));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await staff.call('POST', path, body({ version: 2 }))).body!.error.code).toBe(
      'call_closed',
    );
    expect(await drafts(pid)).toHaveLength(2);
  });

  it('refuses without consent, for non-members, for unanswered speakers, and changes nothing', async () => {
    const { pid, path } = await bookWithCall();
    const code = async (over: Record<string, unknown>, who = staff) => {
      const r = await who.call('POST', path, body(over));
      return [r.status, r.body!.error.code];
    };
    expect((await code({ consentConfirmed: false }))[0]).toBe(400);
    expect((await code({}, owner))[0]).toBe(403);
    expect((await code({}, outsider))[0]).toBe(404);
    const asOutsider = [
      { name: 'Meera S', userId: outsider.id },
      { name: 'Arjun', userId: null },
      { name: 'Guest', userId: null },
    ];
    expect(await code({ speakers: asOutsider })).toEqual([422, 'not_a_member']);
    const oneAnswer = [{ name: 'Meera S', userId: owner.id }];
    const r = await staff.call('POST', path, body({ speakers: oneAnswer }));
    expect(r.body!.error).toMatchObject({
      code: 'speaker_unmatched',
      details: { speakers: ['Arjun', 'Guest'] },
    });
    const nobody = ['Meera S', 'Arjun', 'Guest'].map((name) => ({ name, userId: null }));
    expect(await code({ speakers: nobody })).toEqual([422, 'everyone_skipped']);
    expect(await code({ transcript: 'only notes, no names' })).toEqual([422, 'no_speakers']);
    expect(await code({ version: 9 })).toEqual([409, 'version_conflict']);
    expect(await drafts(pid)).toEqual([]);
    const [call] = await h.sql`
      select status, recording_consent_at from public.call_sessions where project_id = ${pid}`;
    expect(call).toEqual({ status: 'requested', recording_consent_at: null });
  });

  it('splits a long call into parts; only this route takes a long body', async () => {
    const { pid, path } = await bookWithCall();
    const long = 'Arjun: We walked down to the lake and talked until morning.\nMeera S: Yes.\n';
    const speakers = body().speakers.slice(0, 2);
    const r = await staff.call(
      'POST',
      path,
      body({ transcript: long.repeat(4500), speakers }), // over the normal 256 KB
    );
    expect(r.status).toBe(201);
    const mine = (await drafts(pid)).filter((d) => d.author_id === arjun.id);
    expect(mine.length).toBeGreaterThan(30);
    expect(mine.every((d) => d.body_text.length <= 6000)).toBe(true);
    expect(mine[1]!.title).toBe(`Our call, part 2 of ${mine.length}`);
    const elsewhere = await owner.call('POST', `/v1/projects/${pid}/contributions`, {
      id: randomUUID(),
      bodyText: 'x'.repeat(300_000),
    });
    expect(elsewhere.status).toBe(413);
  });

  it('after submit, a feeling is credited to the person who said it', async () => {
    const { pid, path } = await bookWithCall();
    await staff.call('POST', path, body());
    const [draft] = await h.sql<{ id: string }[]>`
      select id from public.contributions where project_id = ${pid} and author_id = ${arjun.id}`;
    const at = `/v1/projects/${pid}/contributions/${draft!.id}`;
    // Arjun takes a line out first, and only what is left goes further.
    const edited = await arjun.call('PATCH', at, {
      version: 1,
      bodyText: 'I was scared of the ragging.',
    });
    await arjun.call('POST', `${at}/submit`, { version: edited.body!.version });
    const seen: ExtractClaimsInput[] = [];
    const model = new MockTextModel((req) => {
      const input = JSON.parse(req.user) as ExtractClaimsInput;
      seen.push(input);
      return JSON.stringify({
        claims: [
          {
            statement: 'The author was scared of the ragging.',
            type: 'feeling',
            feelingOwner: 'author',
            sources: [
              { contributionId: input.contribution.id, excerpt: 'I was scared of the ragging' },
            ],
          },
        ],
      });
    });
    expect((await owner.call('POST', `/v1/projects/${pid}/extract`, {})).status).toBe(202);
    const queue = createQueue(h.workerSql);
    for (let i = 0; i < 20; i++) {
      const did = await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: model,
        sql: h.workerSql,
        store: h.store,
        handlers,
        workerId: 'w-m15',
        leaseSeconds: 30,
        log: () => {},
      });
      if (!did) break;
    }
    const input = seen.find((i) => i.contribution.id === draft!.id)!;
    expect(input.contribution.author.id).toBe(arjun.id);
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    const claims = await h.sql`
      select c.statement, p.linked_user_id from public.claims c
        join public.people p on p.id = c.feeling_owner_person_id where c.project_id = ${pid}`;
    expect(claims).toEqual([
      { statement: 'The author was scared of the ragging.', linked_user_id: arjun.id },
    ]);
  });
});
