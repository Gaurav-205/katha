import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { photoDecisionSchema, VIEW_URL_TTL_SECONDS } from '@storybook/shared';
import { loadBook } from '@storybook/shared/book';
import { audit } from '../lib/audit';
import { ApiError, notFound, UUID_RE } from '../lib/errors';
import { limitHeavyJobs } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const bookRoutes = new Hono<Env>();
for (const path of [
  '/v1/projects/:pid/book',
  '/v1/projects/:pid/photos/*',
  '/v1/projects/:pid/render/*',
]) {
  bookRoutes.use(path, requireUser, requireAdult, loadProject);
}

/** Data for the screen proof: the book from the approved outline, photos as short-lived links. The browser lays it out. */
bookRoutes.get('/v1/projects/:pid/book', async (c) => {
  const { projectId } = c.get('access');
  const { sql, store } = c.get('deps');
  const loaded = await loadBook(
    sql,
    async (p) => (await store.presignGet(p.storageKey, VIEW_URL_TTL_SECONDS)).url,
    projectId,
  );
  if (!loaded)
    throw new ApiError(422, 'no_outline', 'The proof appears once the outline is approved.');
  c.header('Cache-Control', 'private, no-store');
  return c.json({
    book: loaded.book,
    themeId: loaded.themeId,
    themeVersion: loaded.themeVersion,
    unapprovedChapters: loaded.unapprovedChapters,
  });
});

/** Record the choice for a low-resolution photo (smaller, replace, accept with a note, exclude). */
bookRoutes.post(
  '/v1/projects/:pid/photos/:aid/decision',
  requireActor('organiser', 'editor', 'staff'),
  async (c) => {
    const aid = c.req.param('aid');
    if (!UUID_RE.test(aid)) throw notFound();
    const b = await parseBody(c, photoDecisionSchema);
    const { projectId } = c.get('access');
    const user = c.get('user');
    await c.get('deps').sql.begin(async (tx) => {
      const [a] =
        await tx`select 1 from public.assets where id = ${aid} and project_id = ${projectId} and kind = 'photo' and derived_from is null`;
      if (!a) throw notFound();
      await tx`
      insert into public.photo_decisions (project_id, asset_id, decision, note, decided_by)
      values (${projectId}, ${aid}, ${b.decision}, ${b.note}, ${user.id})
      on conflict (project_id, asset_id) do update set decision = excluded.decision, note = excluded.note, decided_by = excluded.decided_by, decided_at = now()`;
      await tx`select public.invalidate_dependants(${projectId}, 'asset', ${aid}, 'photo decision changed')`;
      await audit(tx, {
        projectId,
        actorId: user.id,
        action: 'photo.decided',
        targetType: 'asset',
        targetId: aid,
        detail: { decision: b.decision },
      });
    });
    return c.json({ ok: true });
  },
);

/** Queue interior + cover PDFs. Same content → same job (fingerprint of revisions, photos, decisions). */
bookRoutes.post(
  '/v1/projects/:pid/render/print',
  requireActor('editor', 'staff'),
  limitHeavyJobs,
  async (c) => {
    const { projectId } = c.get('access');
    const { sql } = c.get('deps');
    const loaded = await loadBook(sql, async () => 'x', projectId);
    if (!loaded) throw new ApiError(422, 'no_outline', 'Approve the outline first.');
    if (loaded.unapprovedChapters.length)
      throw new ApiError(
        422,
        'chapters_unapproved',
        `Approve these chapters first: ${loaded.unapprovedChapters.join(', ')}`,
      );
    const fp = createHash('sha256').update(loaded.fingerprint).digest('hex').slice(0, 24);
    const job = await sql.begin(async (tx) => {
      const [j] = await tx<{ id: string; status: string }[]>`
      select id, status from public.enqueue_job(${projectId}, 'render.print', ${`render.print:${projectId}:${fp}`}, '{}'::jsonb, 0, ${c.get('user').id})`;
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'render.print_requested',
        targetType: 'job',
        targetId: j!.id,
      });
      return j!;
    });
    return c.json({ job }, 202);
  },
);
