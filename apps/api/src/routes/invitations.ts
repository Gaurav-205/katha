import { Hono } from 'hono';
import {
  checkTransition,
  invitationClaimSchema,
  invitationCreateSchema,
  type ProjectStatus,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, UUID_RE } from '../lib/errors';
import { rateLimitPerUser } from '../lib/rate-limit';
import { hashToken, inviteLink, newInviteToken } from '../lib/tokens';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Deps, Env } from '../deps';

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

async function sendInviteMail(deps: Deps, to: string, link: string, ttlDays: number) {
  await deps.mailer.send({
    to,
    subject: 'You are invited to add memories to a StoryBook',
    text: `You have been invited to add photos, voice notes and memories to a group book.\n\nOpen this link to join (it works for ${ttlDays} days, once):\n${link}\n\nYou will sign in with this email address before you see anything.`,
  });
}

invitationRoutes.post(
  '/v1/invitations/claim',
  requireUser,
  requireAdult,
  rateLimitPerUser(10, 60_000),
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
  async (c) => {
    const body = await parseBody(c, invitationCreateSchema);
    const access = c.get('access');
    if (body.role === 'editor' && !access.actors.includes('staff'))
      throw forbidden('Only the StoryBook team can add editors.');
    if (!INVITE_OPEN.includes(access.status))
      throw new ApiError(422, 'invites_closed', 'This book is no longer taking new contributors.');
    const deps = c.get('deps');
    const user = c.get('user');
    const { token, hash } = newInviteToken();
    const result = await deps.sql.begin(async (tx) => {
      const [member] = await tx`
      select 1 from public.project_members m join auth.users u on u.id = m.user_id
       where m.project_id = ${access.projectId} and m.revoked_at is null and lower(u.email) = ${body.email}`;
      if (member) throw new ApiError(409, 'already_member', 'This person is already in the book.');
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
      const [inv] = await tx<{ id: string; email: string; role: string; expires_at: Date }[]>`
      insert into public.invitations (project_id, email, role, token_hash, expires_at, created_by, last_sent_at)
      values (${access.projectId}, ${body.email}, ${body.role}, ${hash},
              now() + make_interval(days => ${deps.inviteTtlDays}), ${user.id}, now())
      returning id, email, role, expires_at`;
      await audit(tx, {
        projectId: access.projectId,
        actorId: user.id,
        action: 'invitation.created',
        targetType: 'invitation',
        targetId: inv!.id,
        detail: { role: body.role },
      });
      // Step 2 of the workflow: inviting opens collection.
      if (access.status === 'DRAFT' && checkTransition('DRAFT', 'COLLECTING', access.actors).ok) {
        await tx`update public.projects set status = 'COLLECTING', version = version + 1 where id = ${access.projectId} and status = 'DRAFT'`;
        await audit(tx, {
          projectId: access.projectId,
          actorId: user.id,
          action: 'project.transitioned',
          targetType: 'project',
          targetId: access.projectId,
          detail: { from: 'DRAFT', to: 'COLLECTING', via: 'first_invite' },
        });
      }
      return inv!;
    });
    const link = inviteLink(deps.appBaseUrl, token);
    await sendInviteMail(deps, body.email, link, deps.inviteTtlDays);
    return c.json(
      {
        invitation: {
          id: result.id,
          email: result.email,
          role: result.role,
          expiresAt: result.expires_at,
        },
        link,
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
    await sendInviteMail(deps, inv.email, link, deps.inviteTtlDays);
    return c.json({ link });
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
