import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, newBook, tokenFrom, type TestUser } from './test/harness';

// M16: who gets which email, and what happens when the email provider is down.
const h = createHarness();
h.deps.teamEmail = 'team@storybook.test';
afterAll(() => h.close());
afterEach(() => vi.restoreAllMocks());
const providerDown = () =>
  vi.spyOn(h.mailer, 'send').mockRejectedValue(new Error('no route to secret@x.test'));
const mailsTo = (email: string) => h.mailer.sent.filter((m) => m.to === email);

let owner: TestUser, friend: TestUser, staff: TestUser;
beforeAll(async () => {
  [owner, friend, staff] = await Promise.all([h.user(), h.user(), h.user({ staff: true })]);
});
const request = (friendEmails: string[]) => ({
  id: randomUUID(),
  title: 'Mail book',
  styleInterest: 'classic',
  friendEmails,
  preferredTimes: 'Any evening',
  timeZone: 'Asia/Kolkata',
  termsAccepted: true,
});

describe('emails', () => {
  it('request, call and words-ready go to the right people, with the time in their zone', async () => {
    const waiting = `never-joined-${randomUUID()}@storybook.test`;
    const body = request([friend.email, waiting]);
    const r = await owner.call('POST', '/v1/requests', body);
    expect(r.body!.emailed).toBe(true);
    expect(mailsTo(friend.email)[0]!.text).toContain(r.body!.invitations[0].link);
    // Strangers are not told what the book is called: that text is written by a user.
    expect(mailsTo(waiting)[0]!.text).not.toContain('Mail book');
    expect(mailsTo(owner.email)[0]!.subject).toBe('We have your Katha request');
    expect(mailsTo('team@storybook.test')).toHaveLength(1);
    // The same form again sends nothing more.
    const before = h.mailer.sent.length;
    await owner.call('POST', '/v1/requests', body);
    expect(h.mailer.sent.length).toBe(before);

    await friend.call('POST', '/v1/invitations/claim', {
      token: tokenFrom(r.body!.invitations[0].link),
    });
    const [call] = await h.sql`select id from public.call_sessions where project_id = ${body.id}`;
    const at = `/v1/projects/${body.id}/calls/${call!.id}`;
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const planned = await staff.call('POST', `${at}/schedule`, {
      scheduledAt: `${day}T14:00:00.000Z`,
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
      version: 1,
    });
    expect(planned.body!.emailed).toBe(true);
    for (const u of [owner, friend]) {
      const mail = mailsTo(u.email).at(-1)!;
      expect(mail.subject).toBe('Your Katha group call');
      expect(mail.text).toMatch(/7:30\spm/i); // 14:00 UTC in Kolkata
      expect(mail.text).toContain('https://meet.google.com/abc-defg-hij');
      expect(mail.text).toContain('will be recorded');
    }
    expect(mailsTo(waiting)).toHaveLength(1); // not a member: only the invitation
    expect(mailsTo(staff.email)).toHaveLength(0);

    const done = await staff.call('POST', `${at}/import`, {
      transcript: 'Friend: my private words\nOwner: hm',
      speakers: [
        { name: 'Friend', userId: friend.id },
        { name: 'Owner', userId: null },
      ],
      consentConfirmed: true,
      version: 2,
    });
    expect(done.body!.emailed).toBe(true);
    expect(mailsTo(friend.email).at(-1)!.subject).toMatch(/ready to check/);
    expect(mailsTo(friend.email).at(-1)!.text).not.toContain('my private words');
    expect(mailsTo(owner.email).at(-1)!.subject).toBe('Your Katha group call'); // had no drafts
  });

  it('a cancelled call is announced only if a time had been sent', async () => {
    const u = await h.user();
    const cancel = async (schedule: boolean) => {
      const body = request([]);
      await u.call('POST', '/v1/requests', body);
      const [call] = await h.sql`select id from public.call_sessions where project_id = ${body.id}`;
      const at = `/v1/projects/${body.id}/calls/${call!.id}`;
      if (schedule)
        await staff.call('POST', `${at}/schedule`, {
          scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
          meetingUrl: 'https://meet.google.com/abc-defg-hij',
          version: 1,
        });
      await staff.call('POST', `${at}/cancel`, { version: schedule ? 2 : 1 });
      return mailsTo(u.email).at(-1)!.subject;
    };
    expect(await cancel(false)).toBe('We have your Katha request');
    expect(await cancel(true)).toBe('Your Katha group call is cancelled');
  });

  it('if email is down the link is still returned, the work is kept, and nothing private is logged', async () => {
    const pid = (await owner.call('POST', '/v1/projects', newBook())).body!.id as string;
    providerDown();
    const path = `/v1/projects/${pid}/invitations`;
    const inv = await owner.call('POST', path, { email: friend.email });
    expect(inv.status).toBe(201);
    expect(inv.body!.emailed).toBe(false);
    const again = await owner.call('POST', `${path}/${inv.body!.invitation.id}/resend`);
    expect([again.status, again.body!.emailed]).toEqual([200, false]);
    const claim = await friend.call('POST', '/v1/invitations/claim', {
      token: tokenFrom(again.body!.link),
    });
    expect(claim.body).toEqual({ projectId: pid });

    const r = await owner.call('POST', '/v1/requests', request([friend.email]));
    expect([r.status, r.body!.emailed, r.body!.invitations.length]).toEqual([201, false, 1]);

    const logs = h.logs.join('\n');
    expect(logs).toContain('mail.failed');
    for (const secret of [friend.email, 'secret@x.test', tokenFrom(again.body!.link)])
      expect(logs).not.toContain(secret);
  });

  it('member addresses cannot be read from the browser', async () => {
    const r = await owner.client.rpc('member_emails', { p_project: randomUUID() });
    expect(r.error?.code).toBe('42501');
  });
});
