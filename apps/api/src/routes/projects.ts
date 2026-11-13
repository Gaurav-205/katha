import { Hono } from 'hono';
import {
  checkTransition,
  projectCreateSchema,
  projectUpdateSchema,
  transitionSchema,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, forbidden, staleVersion } from '../lib/errors';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const projectRoutes = new Hono<Env>();
projectRoutes.use('/v1/projects', requireUser, requireAdult);
projectRoutes.use('/v1/projects/*', requireUser, requireAdult);
projectRoutes.use('/v1/projects/:pid', loadProject);
projectRoutes.use('/v1/projects/:pid/*', loadProject);

/** Screen 1: create a book. Creator becomes organiser. */
projectRoutes.post('/v1/projects', async (c) => {
  const b = await parseBody(c, projectCreateSchema);
  const { sql } = c.get('deps');
  const user = c.get('user');
  const project = await sql.begin(async (tx) => {
    const [p] = await tx<{ id: string; status: string; version: number }[]>`
      insert into public.projects (owner_id, title, occasion, intended_reader, group_name, period_text,
                                   finish_by, contribution_deadline, revision_rounds, terms_accepted_at)
      values (${user.id}, ${b.title}, ${b.occasion}, ${b.intendedReader}, ${b.groupName}, ${b.periodText},
              ${b.finishBy}, coalesce(${b.contributionDeadline}::date, current_date + 7), ${b.revisionRounds}, now())
      returning id, status, version`;
    await tx`insert into public.project_members (project_id, user_id, role) values (${p!.id}, ${user.id}, 'organiser')`;
    await audit(tx, {
      projectId: p!.id,
      actorId: user.id,
      action: 'project.created',
      targetType: 'project',
      targetId: p!.id,
    });
    return p!;
  });
  return c.json(project, 201);
});

/** Edit the brief. Stale `version` returns 409 (rule 7). */
projectRoutes.patch('/v1/projects/:pid', requireActor('organiser', 'staff'), async (c) => {
  const { version, ...b } = await parseBody(c, projectUpdateSchema);
  const { sql } = c.get('deps');
  const { projectId } = c.get('access');
  const fields = Object.keys(b);
  const updated = await sql.begin(async (tx) => {
    const [p] = await tx<{ id: string; version: number }[]>`
      update public.projects set
        title = coalesce(${b.title ?? null}, title),
        occasion = coalesce(${b.occasion ?? null}, occasion),
        intended_reader = coalesce(${b.intendedReader ?? null}, intended_reader),
        group_name = coalesce(${b.groupName ?? null}, group_name),
        period_text = coalesce(${b.periodText ?? null}, period_text),
        finish_by = case when ${'finishBy' in b} then ${b.finishBy ?? null}::date else finish_by end,
        contribution_deadline = case when ${'contributionDeadline' in b}
                                     then ${b.contributionDeadline ?? null}::date else contribution_deadline end,
        revision_rounds = coalesce(${b.revisionRounds ?? null}, revision_rounds),
        version = version + 1
      where id = ${projectId} and version = ${version}
      returning id, version`;
    if (!p) return null;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'project.updated',
      targetType: 'project',
      targetId: projectId,
      detail: { fields },
    });
    return p;
  });
  if (!updated) throw staleVersion({ version: c.get('access').version });
  return c.json(updated);
});

/** Move the project through the state machine in packages/shared. */
projectRoutes.post('/v1/projects/:pid/transition', async (c) => {
  const body = await parseBody(c, transitionSchema);
  const access = c.get('access');
  const check = checkTransition(access.status, body.to, access.actors);
  if (!check.ok) {
    if (check.reason === 'not_allowed') throw forbidden();
    throw new ApiError(
      409,
      check.reason,
      `A book cannot move from ${access.status} to ${body.to} here.`,
    );
  }
  const { sql } = c.get('deps');
  const updated = await sql.begin(async (tx) => {
    const [p] = await tx<{ id: string; status: string; version: number }[]>`
      update public.projects set status = ${body.to}, version = version + 1
       where id = ${access.projectId} and version = ${body.version} and status = ${access.status}
      returning id, status, version`;
    if (!p) return null;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'project.transitioned',
      targetType: 'project',
      targetId: access.projectId,
      detail: { from: access.status, to: body.to },
    });
    return p;
  });
  if (!updated) throw staleVersion({ version: access.version, status: access.status });
  return c.json(updated);
});
