import type { MiddlewareHandler } from 'hono';
import type { Actor, MemberRole, ProjectStatus } from '@storybook/shared';
import { forbidden, mfaRequired, notFound, UUID_RE } from '../lib/errors';
import type { Env } from '../deps';

/** Loads the caller's access to `:pid`. Non-members (and unknown or malformed IDs) get 404, never 403. */
export const loadProject: MiddlewareHandler<Env> = async (c, next) => {
  const pid = c.req.param('pid') ?? '';
  if (!UUID_RE.test(pid)) throw notFound();
  const user = c.get('user');
  const { sql } = c.get('deps');
  const [row] = await sql<{ status: ProjectStatus; version: number; role: MemberRole | null }[]>`
    select p.status, p.version, m.role
      from public.projects p
      left join public.project_members m
        on m.project_id = p.id and m.user_id = ${user.id} and m.revoked_at is null
     where p.id = ${pid}`;
  // Same answer whether or not the book exists, so it reveals nothing.
  if (!row?.role && user.needsMfa) throw mfaRequired();
  if (!row || (!row.role && !user.isStaff)) throw notFound();
  const actors: Actor[] = [];
  if (row.role) actors.push(row.role);
  if (user.isStaff) actors.push('staff');
  c.set('access', {
    projectId: pid,
    status: row.status,
    version: row.version,
    role: row.role,
    actors,
  });
  await next();
};

/** 403 unless the caller holds one of `allowed` (member roles or 'staff') in this project. */
export const requireActor =
  (...allowed: Actor[]): MiddlewareHandler<Env> =>
  async (c, next) => {
    if (!c.get('access').actors.some((a) => allowed.includes(a))) throw forbidden();
    await next();
  };
