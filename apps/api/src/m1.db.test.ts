import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, newBook, tokenFrom, type TestUser } from './test/harness';

const h = createHarness();
afterAll(() => h.close());

let organiser: TestUser, contributor: TestUser, outsider: TestUser;
let pid: string;

beforeAll(async () => {
  [organiser, contributor, outsider] = await Promise.all([h.user(), h.user(), h.user()]);
  const created = await organiser.call('POST', '/v1/projects', newBook());
  expect(created.status).toBe(201);
  pid = created.body!.id;
  const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
    email: contributor.email,
  });
  expect(inv.status).toBe(201);
  expect(
    (await contributor.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) }))
      .status,
  ).toBe(200);
});

const auditCount = async (action: string, projectId: string | null = pid) =>
  Number(
    (
      await h.sql`select count(*)::int as n from public.audit_events where action = ${action}
    and project_id is not distinct from ${projectId}`
    )[0]!.n,
  );

describe('accounts and attestation', () => {
  it('a signed-in user who has not confirmed 18+ cannot create a book', async () => {
    const minorUnknown = await h.user({ adult: false });
    const res = await minorUnknown.call('POST', '/v1/projects', newBook());
    expect(res).toMatchObject({ status: 403, body: { error: { code: 'attestation_required' } } });
    const set = await minorUnknown.call('POST', '/v1/me/profile', {
      displayName: 'Kim',
      adultAttested: true,
    });
    expect(set.status).toBe(200);
    expect((await minorUnknown.call('POST', '/v1/projects', newBook())).status).toBe(201);
  });

  it('attestation must be explicitly true', async () => {
    const u = await h.user({ adult: false });
    expect(
      (await u.call('POST', '/v1/me/profile', { displayName: 'Kim', adultAttested: false })).status,
    ).toBe(400);
  });
});

describe('projects', () => {
  it('creating a book makes the creator organiser, status DRAFT, with audit', async () => {
    const res = await organiser.call('POST', '/v1/projects', newBook('Audit me'));
    expect(res.body).toMatchObject({ status: 'DRAFT', version: 1 });
    const [m] =
      await h.sql`select role from public.project_members where project_id = ${res.body!.id} and user_id = ${organiser.id}`;
    expect(m!.role).toBe('organiser');
    expect(await auditCount('project.created', res.body!.id)).toBe(1);
    const [p] =
      await h.sql`select contribution_deadline - current_date as days, terms_accepted_at from public.projects where id = ${res.body!.id}`;
    expect(p).toMatchObject({ days: 7 });
    expect(p!.terms_accepted_at).not.toBeNull();
  });

  it('validation errors come back as 400 with field issues', async () => {
    const res = await organiser.call('POST', '/v1/projects', { title: '', termsAccepted: false });
    expect(res.status).toBe(400);
    expect(res.body!.error.details.map((i: { path: string[] }) => i.path[0])).toEqual([
      'title',
      'termsAccepted',
    ]);
  });

  it('a stale edit returns 409 and does not overwrite', async () => {
    const { body: p } = await organiser.call('POST', '/v1/projects', newBook('v'));
    expect(
      (await organiser.call('PATCH', `/v1/projects/${p!.id}`, { title: 'first', version: 1 }))
        .status,
    ).toBe(200);
    const stale = await organiser.call('PATCH', `/v1/projects/${p!.id}`, {
      title: 'second',
      version: 1,
    });
    expect(stale).toMatchObject({ status: 409, body: { error: { code: 'version_conflict' } } });
    const [row] = await h.sql`select title from public.projects where id = ${p!.id}`;
    expect(row!.title).toBe('first');
  });

  it('first invite moves DRAFT to COLLECTING; illegal and system-only moves are refused', async () => {
    const [p] = await h.sql`select status, version from public.projects where id = ${pid}`;
    expect(p!.status).toBe('COLLECTING');
    const skip = await organiser.call('POST', `/v1/projects/${pid}/transition`, {
      to: 'CHAPTER_REVIEW',
      version: p!.version,
    });
    expect(skip).toMatchObject({ status: 409, body: { error: { code: 'illegal_transition' } } });
    const contributorMove = await contributor.call('POST', `/v1/projects/${pid}/transition`, {
      to: 'FACT_REVIEW',
      version: p!.version,
    });
    expect(contributorMove.status).toBe(403);
  });

  it('organiser transitions with version check and audit', async () => {
    const { body: b } = await organiser.call('POST', '/v1/projects', newBook('t'));
    const ok = await organiser.call('POST', `/v1/projects/${b!.id}/transition`, {
      to: 'COLLECTING',
      version: 1,
    });
    expect(ok.body).toMatchObject({ status: 'COLLECTING', version: 2 });
    const stale = await organiser.call('POST', `/v1/projects/${b!.id}/transition`, {
      to: 'CANCELLED',
      version: 1,
    });
    expect(stale.status).toBe(409);
    expect(await auditCount('project.transitioned', b!.id)).toBe(1);
  });
});

describe('non-members get 404 on every project route', () => {
  const routes = (p: string): [string, string, unknown][] => [
    ['PATCH', `/v1/projects/${p}`, { title: 'x', version: 1 }],
    ['POST', `/v1/projects/${p}/transition`, { to: 'FACT_REVIEW', version: 1 }],
    ['POST', `/v1/projects/${p}/invitations`, { email: 'x@storybook.test' }],
    ['POST', `/v1/projects/${p}/invitations/00000000-0000-0000-0000-000000000000/resend`, {}],
    ['POST', `/v1/projects/${p}/invitations/00000000-0000-0000-0000-000000000000/withdraw`, {}],
    ['DELETE', `/v1/projects/${p}/members/00000000-0000-0000-0000-000000000000`, undefined],
    ['POST', `/v1/projects/${p}/people`, { displayName: 'x' }],
    [
      'PATCH',
      `/v1/projects/${p}/people/00000000-0000-0000-0000-000000000000`,
      { displayName: 'x', version: 1 },
    ],
  ];

  it('real project, outsider', async () => {
    for (const [m, path, body] of routes(pid)) {
      const res = await outsider.call(m, path, body);
      expect(res.status, `${m} ${path}`).toBe(404);
    }
  });

  it('unknown and malformed ids look the same', async () => {
    for (const p of ['00000000-0000-0000-0000-000000000000', 'not-a-uuid']) {
      expect(
        (await outsider.call('PATCH', `/v1/projects/${p}`, { title: 'x', version: 1 })).status,
      ).toBe(404);
    }
  });

  it('RLS: outsider reads nothing of the project', async () => {
    const { data } = await outsider.client.from('projects').select('id').eq('id', pid);
    expect(data).toEqual([]);
  });
});

describe('invitations', () => {
  it('stores only the SHA-256 of the token', async () => {
    const res = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
      email: 'hash-check@storybook.test',
    });
    const token = tokenFrom(res.body!.link);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] =
      await h.sql`select token_hash from public.invitations where id = ${res.body!.invitation.id}`;
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    const leaks =
      await h.sql`select count(*)::int as n from public.invitations where token_hash = ${token}`;
    expect(leaks[0]!.n).toBe(0);
    expect(h.mailer.sent.at(-1)!.to).toBe('hash-check@storybook.test');
  });

  it('contributor cannot invite, resend or withdraw', async () => {
    const res = await contributor.call('POST', `/v1/projects/${pid}/invitations`, {
      email: 'x@storybook.test',
    });
    expect(res.status).toBe(403);
    const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
      email: 'nope@storybook.test',
    });
    const iid = inv.body!.invitation.id;
    expect(
      (await contributor.call('POST', `/v1/projects/${pid}/invitations/${iid}/resend`, {})).status,
    ).toBe(403);
    expect(
      (await contributor.call('POST', `/v1/projects/${pid}/invitations/${iid}/withdraw`, {}))
        .status,
    ).toBe(403);
  });

  it('organiser cannot invite an editor; duplicate live invites are refused', async () => {
    expect(
      (
        await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
          email: 'ed@storybook.test',
          role: 'editor',
        })
      ).status,
    ).toBe(403);
    const again = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
      email: 'nope@storybook.test',
    });
    expect(again).toMatchObject({ status: 409, body: { error: { code: 'already_invited' } } });
    const member = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
      email: contributor.email,
    });
    expect(member.body!.error.code).toBe('already_member');
  });

  it('withdrawn, expired, used, wrong-account and garbage tokens all reveal nothing', async () => {
    const invitee = await h.user();
    const make = async () =>
      (await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: invitee.email }))
        .body!;

    const withdrawn = await make();
    await organiser.call(
      'POST',
      `/v1/projects/${pid}/invitations/${withdrawn.invitation.id}/withdraw`,
      {},
    );

    const expired = await make();
    await h.sql`update public.invitations set expires_at = now() - interval '1 minute' where id = ${expired.invitation.id}`;

    const resent = await make();
    const oldToken = tokenFrom(resent.link);
    const fresh = await organiser.call(
      'POST',
      `/v1/projects/${pid}/invitations/${resent.invitation.id}/resend`,
      {},
    );
    const [r] =
      await h.sql`select resend_count from public.invitations where id = ${resent.invitation.id}`;
    expect(r!.resend_count).toBe(1);

    const answers: Awaited<ReturnType<TestUser['call']>>[] = [];
    for (const token of [
      tokenFrom(withdrawn.link),
      tokenFrom(expired.link),
      oldToken,
      'x'.repeat(43),
      'short',
    ]) {
      answers.push(await invitee.call('POST', '/v1/invitations/claim', { token }));
    }
    // someone else holding the live link
    answers.push(
      await outsider.call('POST', '/v1/invitations/claim', { token: tokenFrom(fresh.body!.link) }),
    );
    const shape = (a: (typeof answers)[number]) => ({
      status: a.status,
      code: a.body!.error.code,
      message: a.body!.error.message,
    });
    for (const a of answers) expect(shape(a)).toEqual(shape(answers[0]!));
    expect(answers[0]).toMatchObject({
      status: 404,
      body: { error: { code: 'invitation_invalid' } },
    });

    const ok = await invitee.call('POST', '/v1/invitations/claim', {
      token: tokenFrom(fresh.body!.link),
    });
    expect(ok.body).toEqual({ projectId: pid });
    const reuse = await invitee.call('POST', '/v1/invitations/claim', {
      token: tokenFrom(fresh.body!.link),
    });
    expect(shape(reuse)).toEqual(shape(answers[0]!));
  });

  it('claim is rate limited', async () => {
    const u = await h.user();
    let last = 0;
    for (let i = 0; i < 11; i++)
      last = (await u.call('POST', '/v1/invitations/claim', { token: 'y'.repeat(43) })).status;
    expect(last).toBe(429);
  });
});

describe('members', () => {
  it('a revoked member loses access immediately, in the API and through RLS', async () => {
    const m = await h.user();
    const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: m.email });
    await m.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
    expect((await m.client.from('projects').select('id').eq('id', pid)).data).toHaveLength(1);

    expect((await contributor.call('DELETE', `/v1/projects/${pid}/members/${m.id}`)).status).toBe(
      403,
    );
    expect((await organiser.call('DELETE', `/v1/projects/${pid}/members/${m.id}`)).status).toBe(
      200,
    );

    expect((await m.client.from('projects').select('id').eq('id', pid)).data).toEqual([]);
    expect(
      (await m.client.from('project_members').select('user_id').eq('project_id', pid)).data,
    ).toEqual([]);
    expect((await m.call('POST', `/v1/projects/${pid}/people`, { displayName: 'x' })).status).toBe(
      404,
    );
    expect(await auditCount('member.revoked')).toBeGreaterThanOrEqual(1);
  });

  it('organiser cannot remove themself', async () => {
    expect(
      (await organiser.call('DELETE', `/v1/projects/${pid}/members/${organiser.id}`)).status,
    ).toBe(422);
  });
});

describe('people in the story', () => {
  it('organiser adds and edits with version checks; contributor cannot', async () => {
    const add = await organiser.call('POST', `/v1/projects/${pid}/people`, {
      displayName: 'Dev',
      relationshipContext: 'Roommate',
    });
    expect(add.status).toBe(201);
    const id = add.body!.id;
    expect(
      (
        await organiser.call('PATCH', `/v1/projects/${pid}/people/${id}`, {
          displayName: 'Devansh',
          version: 1,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await organiser.call('PATCH', `/v1/projects/${pid}/people/${id}`, {
          displayName: 'D',
          version: 1,
        })
      ).status,
    ).toBe(409);
    expect(
      (await contributor.call('POST', `/v1/projects/${pid}/people`, { displayName: 'x' })).status,
    ).toBe(403);
    const { data } = await contributor.client.from('people').select('display_name').eq('id', id);
    expect(data).toEqual([{ display_name: 'Devansh' }]);
  });
});

describe('every write is audited', () => {
  it('each M1 action has audit rows', async () => {
    for (const action of [
      'project.created',
      'invitation.created',
      'invitation.claimed',
      'invitation.resent',
      'invitation.withdrawn',
      'member.revoked',
      'person.created',
      'person.updated',
      'project.updated',
      'project.transitioned',
    ]) {
      expect(
        Number(
          (
            await h.sql`select count(*)::int as n from public.audit_events where action = ${action}`
          )[0]!.n,
        ),
        action,
      ).toBeGreaterThan(0);
    }
    expect(await auditCount('profile.updated', null)).toBeGreaterThan(0);
  });

  it('the browser cannot write directly or read the audit log', async () => {
    const insert = await contributor.client
      .from('projects')
      .insert({ owner_id: contributor.id, title: 'hack' });
    expect(insert.error).not.toBeNull();
    const { data } = await contributor.client.from('audit_events').select('id').limit(1);
    expect(data).toEqual([]);
  });
});
