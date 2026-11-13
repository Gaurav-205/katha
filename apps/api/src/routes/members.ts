import { Hono } from 'hono';
import { personCreateSchema, personUpdateSchema } from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, notFound, staleVersion, UUID_RE } from '../lib/errors';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const memberRoutes = new Hono<Env>();
memberRoutes.use('/v1/projects/:pid/members/*', requireUser, requireAdult, loadProject);
memberRoutes.use('/v1/projects/:pid/people', requireUser, requireAdult, loadProject);
memberRoutes.use('/v1/projects/:pid/people/*', requireUser, requireAdult, loadProject);

/** Revoke a member. Access ends at once (API and RLS both check revoked_at). Files already downloaded cannot be recalled. */
memberRoutes.delete(
  '/v1/projects/:pid/members/:uid',
  requireActor('organiser', 'staff'),
  async (c) => {
    const uid = c.req.param('uid');
    if (!UUID_RE.test(uid)) throw notFound();
    const user = c.get('user');
    const { projectId } = c.get('access');
    if (uid === user.id)
      throw new ApiError(
        422,
        'cannot_remove_self',
        'You cannot remove yourself from your own book.',
      );
    const { sql } = c.get('deps');
    const removed = await sql.begin(async (tx) => {
      const [m] = await tx<{ role: string }[]>`
      select role from public.project_members where project_id = ${projectId} and user_id = ${uid} and revoked_at is null for update`;
      if (!m) return false;
      if (m.role === 'organiser')
        throw new ApiError(422, 'cannot_remove_organiser', 'The organiser cannot be removed.');
      await tx`update public.project_members set revoked_at = now() where project_id = ${projectId} and user_id = ${uid}`;
      await audit(tx, {
        projectId,
        actorId: user.id,
        action: 'member.revoked',
        targetType: 'profile',
        targetId: uid,
      });
      return true;
    });
    if (!removed) throw notFound();
    return c.json({ ok: true });
  },
);

/** People in the story: not app users (product-spec "Who uses it"). */
memberRoutes.post(
  '/v1/projects/:pid/people',
  requireActor('organiser', 'editor', 'staff'),
  async (c) => {
    const b = await parseBody(c, personCreateSchema);
    const { sql } = c.get('deps');
    const { projectId } = c.get('access');
    const person = await sql.begin(async (tx) => {
      const [p] = await tx<{ id: string; version: number }[]>`
      insert into public.people (project_id, display_name, relationship_context)
      values (${projectId}, ${b.displayName}, ${b.relationshipContext}) returning id, version`;
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'person.created',
        targetType: 'person',
        targetId: p!.id,
      });
      return p!;
    });
    return c.json(person, 201);
  },
);

memberRoutes.patch(
  '/v1/projects/:pid/people/:personId',
  requireActor('organiser', 'editor', 'staff'),
  async (c) => {
    const personId = c.req.param('personId');
    if (!UUID_RE.test(personId)) throw notFound();
    const { version, ...b } = await parseBody(c, personUpdateSchema);
    const { sql } = c.get('deps');
    const { projectId } = c.get('access');
    const result = await sql.begin(async (tx) => {
      const [exists] = await tx<
        { version: number }[]
      >`select version from public.people where id = ${personId} and project_id = ${projectId}`;
      if (!exists) return 'missing' as const;
      const [p] = await tx<{ id: string; version: number }[]>`
      update public.people set
        display_name = coalesce(${b.displayName ?? null}, display_name),
        relationship_context = coalesce(${b.relationshipContext ?? null}, relationship_context),
        version = version + 1
      where id = ${personId} and project_id = ${projectId} and version = ${version}
      returning id, version`;
      if (!p) return { stale: exists.version };
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'person.updated',
        targetType: 'person',
        targetId: personId,
      });
      return p;
    });
    if (result === 'missing') throw notFound();
    if ('stale' in result) throw staleVersion({ version: result.stale });
    return c.json(result);
  },
);
