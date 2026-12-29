import { Hono } from 'hono';
import {
  invitationClaimSchema,
  invitationCreateSchema,
  type ProjectStatus,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { openCollection } from '../lib/books';
import { ApiError, forbidden, notFound, UUID_RE } from '../lib/errors';
import { insertInvitation, inviteMailKey } from '../lib/invites';
import { inviteMail, trySend } from '../lib/mail';
import { limitInvites, rateLimitPerUser } from '../lib/rate-limit';
import { hashToken, inviteLink, newInviteToken } from '../lib/tokens';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const invitationRoutes = new Hono<Env>();

const INVITE_OPEN: ProjectStatus[] = [
  'DRAFT',
  'COLLECTING',
  'FACT_REVIEW',
  'OUTLINE_APPROVED',
  'CHAPTER_REVIEW',
  'PROOF_REVIEW',
];

const invalidInvite = () =>
  // Same answer for unknown, expired, withdrawn, used and wrong-account tokens: reveal nothing.
  new ApiError(
    404,
    'invitation_invalid',
    'This invitation link does not work for this account. It may have expired, been withdrawn or already used, or it was sent to a different email address. Ask the organiser to send a new one.',
  );

invitationRoutes.post(
  '/v1/invitations/claim',
  requireUser,
  requireAdult,
  rateLimitPerUser('claim', 10, 60),
  async (c) => {
    let token: string;
    try {
      ({ token } = await parseBody(c, invitationClaimSchema));
    } catch {
      throw invalidInvite();
    }
    const { sql } = c.get('deps');
    const user = c.get('user');
    const projectId = await sql.begin(async (tx) => {
      // Single use: the update only succeeds once, and only for a live invite sent to this account's email.
      const [inv] = await tx<{ id: string; project_id: string; role: string }[]>`
      update public.invitations i set claimed_by = ${user.id}, claimed_at = now()
        from public.projects p
       where i.token_hash = ${hashToken(token)} and p.id = i.project_id
         and i.claimed_at is null and i.revoked_at is null and i.expires_at > now()
         and i.email = ${user.email} and p.status <> 'CANCELLED'
      returning i.id, i.project_id, i.role`;
      if (!inv) return null;
      await tx`
      insert into public.project_members (project_id, user_id, role) values (${inv.project_id}, ${user.id}, ${inv.role}::public.member_role)
      on conflict (project_id, user_id) do update
        set role = case when project_members.revoked_at is null then project_members.role else excluded.role end,
            joined_at = case when project_members.revoked_at is null then project_members.joined_at else now() end,
            revoked_at = null`;
      await audit(tx, {
        projectId: inv.project_id,
        actorId: user.id,
        action: 'invitation.claimed',
        targetType: 'invitation',
        targetId: inv.id,
      });
      return inv.project_id;
    });
    if (!projectId) throw invalidInvite();
    return c.json({ projectId });
  },
);

invitationRoutes.use('/v1/projects/:pid/invitations', requireUser, requireAdult, loadProject);
invitationRoutes.use('/v1/projects/:pid/invitations/*', requireUser, requireAdult, loadProject);

/** Screen 2: invite. Returns the link once; only its hash is stored. */
invitationRoutes.post(
  '/v1/projects/:pid/invitations',
  requireActor('organiser', 'staff'),
  limitInvites,
  async (c) => {
    const body = await parseBody(c, invitationCreateSchema);
    const access = c.get('access');
    if (body.role === 'editor' && !access.actors.includes('staff'))
      throw forbidden('Only the Katha team can add editors.');
    if (!INVITE_OPEN.includes(access.status))
      throw new ApiError(422, 'invites_closed', 'This book is no longer taking new contributors.');
    const deps = c.get('deps');
    const user = c.get('user');
    const result = await deps.sql.begin(async (tx) => {
      const [m] = await tx<{ member: boolean }[]>`
        select public.is_member_email(${access.projectId}, ${body.email}) as member`;
      if (m!.member)
        throw new ApiError(409, 'already_member', 'This person is already in the book.');
      const [pending] = await tx`
      select 1 from public.invitations
       where project_id = ${access.projectId} and email = ${body.email}
         and claimed_at is null and revoked_at is null and expires_at > now()`;
      if (pending)
        throw new ApiError(
          409,
          'already_invited',
          'This email already has a live invitation. Use Resend instead.',
        );
      const inv = await insertInvitation(tx, deps, {
        projectId: access.projectId,
        email: body.email,
        role: body.role,
        invitedBy: user.id,
      });
      await openCollection(tx, access, user.id);
      return inv;
    });
    // The link is shown only now, so it is returned whether or not the email went out.
    const emailed = await trySend(deps, inviteMailKey(result.link), [
      inviteMail(deps, body.email, result.link),
    ]);
    return c.json(
      {
        invitation: {
          id: result.id,
          email: result.email,
          role: result.role,
          expiresAt: result.expires_at,
        },
        link: result.link,
        emailed,
      },
      201,
    );
  },
);

async function loadPendingInvite(c: import('hono').Context<Env>) {
  const iid = c.req.param('iid') ?? '';
  if (!UUID_RE.test(iid)) throw notFound();
  const [inv] = await c.get('deps').sql<
    { id: string; email: string; claimed_at: Date | null; revoked_at: Date | null }[]
  >`
    select id, email, claimed_at, revoked_at from public.invitations where id = ${iid} and project_id = ${c.get('access').projectId}`;
  if (!inv) throw notFound();
  if (inv.claimed_at)
    throw new ApiError(409, 'already_claimed', 'This invitation has already been used.');
  if (inv.revoked_at)
    throw new ApiError(409, 'withdrawn', 'This invitation was withdrawn. Send a new one instead.');
  return inv;
}

/** Resend issues a fresh token and expiry; the old link stops working. */
invitationRoutes.post(
  '/v1/projects/:pid/invitations/:iid/resend',
  requireActor('organiser', 'staff'),
  limitInvites,
  async (c) => {
    const inv = await loadPendingInvite(c);
    const deps = c.get('deps');
    const { projectId } = c.get('access');
    const { token, hash } = newInviteToken();
    await deps.sql.begin(async (tx) => {
      await tx`
      update public.invitations
         set token_hash = ${hash}, expires_at = now() + make_interval(days => ${deps.inviteTtlDays}),
             resend_count = resend_count + 1, last_sent_at = now()
       where id = ${inv.id}`;
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'invitation.resent',
        targetType: 'invitation',
        targetId: inv.id,
      });
    });
    const link = inviteLink(deps.appBaseUrl, token);
    const emailed = await trySend(deps, inviteMailKey(link), [inviteMail(deps, inv.email, link)]);
    return c.json({ link, emailed });
  },
);

invitationRoutes.post(
  '/v1/projects/:pid/invitations/:iid/withdraw',
  requireActor('organiser', 'staff'),
  async (c) => {
    const inv = await loadPendingInvite(c);
    const { sql } = c.get('deps');
    const { projectId } = c.get('access');
    await sql.begin(async (tx) => {
      await tx`update public.invitations set revoked_at = now() where id = ${inv.id}`;
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'invitation.withdrawn',
        targetType: 'invitation',
        targetId: inv.id,
      });
    });
    return c.json({ ok: true });
  },
);
