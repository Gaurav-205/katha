import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, tokenFrom, type TestUser } from './test/harness';

// M14: one form makes a book, its invitations and a call; staff arrange the call.
const h = createHarness();
afterAll(() => h.close());

const request = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  title: 'Request book',
  occasion: 'Farewell',
  styleInterest: 'comic',
  friendEmails: [`f-${randomUUID().slice(0, 8)}@storybook.test`],
  preferredTimes: 'Sunday after 6 in the evening',
  timeZone: 'Asia/Kolkata',
  termsAccepted: true,
  ...over,
});
const inTwoDays = () => new Date(Date.now() + 2 * 86_400_000).toISOString();
const meet = 'https://meet.google.com/abc-defg-hij';
const callOf = async (pid: string) =>
  (await h.sql`select * from public.call_sessions where project_id = ${pid}`)[0]!;

let owner: TestUser;
let staff: TestUser;
beforeAll(async () => {
  [owner, staff] = await Promise.all([h.user(), h.user({ staff: true })]);
});

describe('requesting a book', () => {
  it('makes the book, organiser, invitations and call together, and collection opens', async () => {
    const friend = await h.user();
    const body = request({ friendEmails: [friend.email.toUpperCase(), owner.email] });
    const r = await owner.call('POST', '/v1/requests', body);
    expect(r.status).toBe(201);
    expect(r.body!.projectId).toBe(body.id);
    expect(r.body!.invitations.map((i: { email: string }) => i.email)).toEqual([friend.email]); // not the organiser
    const [p] =
      await h.sql`select status, style_interest from public.projects where id = ${body.id}`;
    expect(p).toMatchObject({ status: 'COLLECTING', style_interest: 'comic' });
    expect(await callOf(body.id)).toMatchObject({ status: 'requested', kind: 'included' });
    const claim = await friend.call('POST', '/v1/invitations/claim', {
      token: tokenFrom(r.body!.invitations[0].link),
    });
    expect(claim.body).toEqual({ projectId: body.id });
  });

  it('the same form sent twice, even at once, makes one book', async () => {
    const body = request();
    const all = await Promise.all([1, 2, 3].map(() => owner.call('POST', '/v1/requests', body)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const [n] = await h.sql`
      select (select count(*)::int from public.call_sessions where project_id = ${body.id}) as calls,
             (select count(*)::int from public.invitations where project_id = ${body.id}) as invites`;
    expect(n).toEqual({ calls: 1, invites: 1 });
  });

  it("someone else's book id is refused and reveals nothing", async () => {
    const body = request();
    await owner.call('POST', '/v1/requests', body);
    const other = await h.user();
    const r = await other.call('POST', '/v1/requests', { ...body, title: 'Mine now' });
    expect([r.status, r.body!.error.code]).toEqual([409, 'id_taken']);
    expect(JSON.stringify(r.body)).not.toContain('Request book');
  });

  it('needs a signed-in adult, valid fields and at most 14 friends', async () => {
    expect((await h.app.request('/v1/requests', { method: 'POST' })).status).toBe(401);
    const minor = await h.user({ adult: false });
    expect((await minor.call('POST', '/v1/requests', request())).status).toBe(403);
    const many = Array.from({ length: 15 }, (_, i) => `x${i}@storybook.test`);
    for (const bad of [{ friendEmails: many }, { termsAccepted: false }, { preferredTimes: '' }])
      expect((await owner.call('POST', '/v1/requests', request(bad))).status).toBe(400);
  });

  it('cannot be used to email strangers without end', async () => {
    const u = await h.user();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      const friendEmails = Array.from({ length: 14 }, () => `s-${randomUUID()}@storybook.test`);
      codes.push((await u.call('POST', '/v1/requests', request({ friendEmails }))).status);
    }
    expect(codes).toEqual([201, 201, 201, 201, 429, 429]); // 60 invitations a day, 14 at a time
  });
});

describe('arranging the call', () => {
  beforeAll(async () => {
    owner = await h.user(); // requests are limited per person per day
  });
  it('only staff can set it; members then see the time and link, outsiders see nothing', async () => {
    const body = request();
    await owner.call('POST', '/v1/requests', body);
    const call = await callOf(body.id);
    const path = `/v1/projects/${body.id}/calls/${call.id}/schedule`;
    const plan = { scheduledAt: inTwoDays(), meetingUrl: meet, version: 1 };
    const outsider = await h.user();
    expect((await owner.call('POST', path, plan)).status).toBe(403);
    expect((await outsider.call('POST', path, plan)).status).toBe(404);
    expect((await staff.call('POST', path, plan)).body).toEqual({
      id: call.id,
      version: 2,
      emailed: true,
    });

    const mine = await owner.client.from('call_sessions').select('status, meeting_url');
    expect(mine.data).toContainEqual({ status: 'scheduled', meeting_url: meet });
    expect((await outsider.client.from('call_sessions').select('id')).data).toEqual([]);
    const write = await owner.client
      .from('call_sessions')
      .update({ meeting_url: 'https://evil.test' })
      .eq('id', call.id);
    expect(write.error?.code).toBe('42501');

    // Another member of staff changed it in the meantime.
    expect((await staff.call('POST', path, plan)).status).toBe(409);
  });

  it('refuses unsafe links, past times and a call from another book', async () => {
    const a = request();
    const b = request();
    await owner.call('POST', '/v1/requests', a);
    await owner.call('POST', '/v1/requests', b);
    const [callA, callB] = [await callOf(a.id), await callOf(b.id)];
    const post = (cid: string, over: object) =>
      staff.call('POST', `/v1/projects/${a.id}/calls/${cid}/schedule`, {
        scheduledAt: inTwoDays(),
        meetingUrl: meet,
        version: 1,
        ...over,
      });
    expect((await post(callA.id, { meetingUrl: 'https://evil.test/meet' })).status).toBe(400);
    expect((await post(callA.id, { meetingUrl: 'http://meet.google.com/a' })).status).toBe(400);
    expect((await post(callA.id, { scheduledAt: '2020-01-01T10:00:00Z' })).status).toBe(400);
    expect((await post(callB.id, {})).status).toBe(404);
  });

  it('a book has one included call; a cancelled one is closed and can be replaced', async () => {
    const body = request();
    await owner.call('POST', '/v1/requests', body);
    const call = await callOf(body.id);
    const add = () => h.sql`
      insert into public.call_sessions (project_id, requested_by) values (${body.id}, ${owner.id})`;
    await expect(add()).rejects.toThrow(/call_sessions_one_included/);
    const cancel = `/v1/projects/${body.id}/calls/${call.id}/cancel`;
    expect((await staff.call('POST', cancel, { version: 1 })).status).toBe(200);
    expect((await staff.call('POST', cancel, { version: 2 })).body!.error.code).toBe('call_closed');
    await add();
  });
});
