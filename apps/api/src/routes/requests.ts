import { Hono } from 'hono';
import { bookRequestSchema } from '@storybook/shared';
import { audit } from '../lib/audit';
import { insertBook, openCollection } from '../lib/books';
import { ApiError } from '../lib/errors';
import { insertInvitation } from '../lib/invites';
import { inviteMail, requestReceivedMail, teamRequestMail, trySend } from '../lib/mail';
import { countInvites, limitRequests } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import type { Env } from '../deps';

export const requestRoutes = new Hono<Env>();

/** "Request your book": one form makes the book, invites the friends and asks for the group call. */
requestRoutes.post('/v1/requests', requireUser, requireAdult, limitRequests, async (c) => {
  const b = await parseBody(c, bookRequestSchema);
  const deps = c.get('deps');
  const user = c.get('user');
  const friends = b.friendEmails.filter((e) => e !== user.email);

  const repeated = async () => {
    const [mine] = await deps.sql`
      select 1 from public.projects where id = ${b.id} and owner_id = ${user.id}`;
    return !!mine;
  };
  // The same form sent again (lost connection, double tap) answers with the book it already made.
  if (await repeated()) return c.json({ projectId: b.id, invitations: [], emailed: true });
  await countInvites(c, friends.length);

  const invitations = await deps.sql.begin(async (tx) => {
    const book = await insertBook(tx, user.id, b);
    if (!book) return null;
    const [call] = await tx<{ id: string }[]>`
      insert into public.call_sessions (project_id, preferred_times, time_zone, requested_by)
      values (${book.id}, ${b.preferredTimes}, ${b.timeZone}, ${user.id}) returning id`;
    await audit(tx, {
      projectId: book.id,
      actorId: user.id,
      action: 'call.requested',
      targetType: 'call_session',
      targetId: call!.id,
    });
    const made = [];
    for (const email of friends)
      made.push(
        await insertInvitation(tx, deps, {
          projectId: book.id,
          email,
          role: 'contributor',
          invitedBy: user.id,
        }),
      );
    if (made.length)
      await openCollection(
        tx,
        { projectId: book.id, status: book.status, actors: ['organiser'] },
        user.id,
      );
    return made;
  });
  if (!invitations) {
    if (await repeated()) return c.json({ projectId: b.id, invitations: [], emailed: true });
    throw new ApiError(409, 'id_taken', 'Please reload the page and send the form again.');
  }
  const [emailed] = await Promise.all([
    trySend(
      deps,
      `request-invites/${b.id}`,
      invitations.map((i) => inviteMail(deps, i.email, i.link)),
    ),
    trySend(deps, `request-received/${b.id}`, [
      requestReceivedMail(deps, user.email, b.id, b.title),
      ...(deps.teamEmail ? [teamRequestMail(deps, deps.teamEmail)] : []),
    ]),
  ]);
  return c.json(
    {
      projectId: b.id,
      invitations: invitations.map(({ email, link }) => ({ email, link })),
      emailed,
    },
    201,
  );
});
