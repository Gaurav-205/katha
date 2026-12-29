import { Hono } from 'hono';
import { bookDeletionSchema, BOOK_DELETE_GRACE_DAYS } from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError } from '../lib/errors';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const deletionRoutes = new Hono<Env>();
deletionRoutes.use('/v1/projects/:pid/deletion', requireUser, requireAdult, loadProject);

/** The organiser asks to delete the whole book. Nothing is removed until the grace period ends (worker: project.delete). */
deletionRoutes.post('/v1/projects/:pid/deletion', requireActor('organiser'), async (c) => {
  const { title } = await parseBody(c, bookDeletionSchema);
  const { projectId } = c.get('access');
  const deleteAfter = await c.get('deps').sql.begin(async (tx) => {
    const [p] = await tx<{ title: string; delete_after: Date | null; ordered: boolean }[]>`
      select title, delete_after, exists (select 1 from public.orders o where o.project_id = p.id) as ordered
        from public.projects p where id = ${projectId} for update`;
    if (p!.title.trim() !== title.trim())
      throw new ApiError(422, 'title_mismatch', 'Type the book title exactly to confirm.');
    // Order records have to be kept, and they point at the book.
    if (p!.ordered)
      throw new ApiError(
        409,
        'has_orders',
        'This book has an order, so it cannot be deleted here. Please contact us.',
      );
    if (p!.delete_after) return p!.delete_after;
    const [u] = await tx<{ delete_after: Date }[]>`
      update public.projects
         set delete_after = now() + make_interval(days => ${BOOK_DELETE_GRACE_DAYS}),
             delete_requested_by = ${c.get('user').id}
       where id = ${projectId} returning delete_after`;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'project.deletion_requested',
      targetType: 'project',
      targetId: projectId,
    });
    return u!.delete_after;
  });
  return c.json({ deleteAfter }, 202);
});

/** Change of mind, any time before the grace period ends. */
deletionRoutes.delete(
  '/v1/projects/:pid/deletion',
  requireActor('organiser', 'staff'),
  async (c) => {
    const { projectId } = c.get('access');
    await c.get('deps').sql.begin(async (tx) => {
      const [p] = await tx`
        update public.projects set delete_after = null, delete_requested_by = null
         where id = ${projectId} and delete_after > now() returning id`;
      if (!p)
        throw new ApiError(
          409,
          'not_scheduled',
          'This book is not waiting to be deleted any more.',
        );
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'project.deletion_cancelled',
        targetType: 'project',
        targetId: projectId,
      });
    });
    return c.json({ ok: true });
  },
);
