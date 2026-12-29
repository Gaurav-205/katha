import { Hono, type Context } from 'hono';
import { callCancelSchema, callScheduleSchema, type CallStatus } from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, notFound, staleVersion, UUID_RE } from '../lib/errors';
import { callCancelledMail, callScheduledMail, mailMembers, trySend } from '../lib/mail';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

/** Staff arrange the group call. Members read it through Supabase (RLS). */
export const callRoutes = new Hono<Env>();
callRoutes.use('/v1/projects/:pid/calls/*', requireUser, requireAdult, loadProject);

/** The call from the address, if it belongs to this book and is still open. */
export async function loadOpenCall(c: Context<Env>) {
  const id = c.req.param('callId') ?? '';
  if (!UUID_RE.test(id)) throw notFound();
  const [call] = await c.get('deps').sql<
    { id: string; status: CallStatus; version: number; time_zone: string; title: string }[]
  >`
    select s.id, s.status, s.version, s.time_zone, p.title
      from public.call_sessions s join public.projects p on p.id = s.project_id
     where s.id = ${id} and s.project_id = ${c.get('access').projectId}`;
  if (!call) throw notFound();
  if (call.status === 'done' || call.status === 'cancelled')
    throw new ApiError(409, 'call_closed', 'This call is already finished or cancelled.');
  return call;
}

callRoutes.post('/v1/projects/:pid/calls/:callId/schedule', requireActor('staff'), async (c) => {
  const b = await parseBody(c, callScheduleSchema);
  const call = await loadOpenCall(c);
  const { projectId } = c.get('access');
  const updated = await c.get('deps').sql.begin(async (tx) => {
    const [row] = await tx<{ id: string; version: number }[]>`
      update public.call_sessions
         set status = 'scheduled', scheduled_at = ${b.scheduledAt}, meeting_url = ${b.meetingUrl}, version = version + 1
       where id = ${call.id} and version = ${b.version} and status in ('requested', 'scheduled')
      returning id, version`;
    if (!row) return null;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'call.scheduled',
      targetType: 'call_session',
      targetId: call.id,
      detail: { scheduledAt: b.scheduledAt },
    });
    return row;
  });
  if (!updated) throw staleVersion({ version: call.version });
  const deps = c.get('deps');
  const planned = { ...b, title: call.title, timeZone: call.time_zone };
  const emailed = await trySend(
    deps,
    `call-scheduled/${call.id}/${updated.version}`,
    mailMembers(deps, projectId, (to) => callScheduledMail(to, planned)),
  );
  return c.json({ ...updated, emailed });
});

callRoutes.post('/v1/projects/:pid/calls/:callId/cancel', requireActor('staff'), async (c) => {
  const b = await parseBody(c, callCancelSchema);
  const call = await loadOpenCall(c);
  const { projectId } = c.get('access');
  const updated = await c.get('deps').sql.begin(async (tx) => {
    const [row] = await tx<{ id: string; version: number }[]>`
      update public.call_sessions set status = 'cancelled', version = version + 1
       where id = ${call.id} and version = ${b.version} and status in ('requested', 'scheduled')
      returning id, version`;
    if (!row) return null;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'call.cancelled',
      targetType: 'call_session',
      targetId: call.id,
    });
    return row;
  });
  if (!updated) throw staleVersion({ version: call.version });
  const deps = c.get('deps');
  // Only people who were given a time need to hear that it is off.
  const emailed = await trySend(
    deps,
    `call-cancelled/${call.id}`,
    call.status === 'scheduled'
      ? mailMembers(deps, projectId, (to) => callCancelledMail(to, call.title))
      : [],
  );
  return c.json({ ...updated, emailed });
});
