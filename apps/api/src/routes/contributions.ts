import { Hono } from 'hono';
import {
  contributionCreateSchema,
  contributionSubmitSchema,
  contributionUpdateSchema,
  type ProjectStatus,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, notFound, staleVersion, UUID_RE } from '../lib/errors';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject } from '../middleware/project';
import type { Env } from '../deps';

export const contributionRoutes = new Hono<Env>();
contributionRoutes.use('/v1/projects/:pid/contributions', requireUser, requireAdult, loadProject);
contributionRoutes.use('/v1/projects/:pid/contributions/*', requireUser, requireAdult, loadProject);

/** New memories only while collecting; authors may keep fixing their own until chapters are drafted. */
const CAN_CREATE: ProjectStatus[] = ['COLLECTING'];
const CAN_EDIT: ProjectStatus[] = ['COLLECTING', 'FACT_REVIEW'];

const closed = () =>
  new ApiError(
    422,
    'collection_closed',
    'This book is no longer taking new or changed memories. Ask the organiser.',
  );

interface Row {
  id: string;
  version: number;
  visibility: string;
  author_id: string;
}

/** Create a draft. The client picks the id, so a retry returns the same draft instead of a second one. */
contributionRoutes.post('/v1/projects/:pid/contributions', async (c) => {
  const b = await parseBody(c, contributionCreateSchema);
  const access = c.get('access');
  const user = c.get('user');
  const { sql } = c.get('deps');
  const result = await sql.begin(async (tx) => {
    const [existing] = await tx<(Row & { project_id: string })[]>`
      select id, version, visibility, author_id, project_id from public.contributions where id = ${b.id}`;
    if (existing) {
      if (existing.author_id !== user.id || existing.project_id !== access.projectId)
        throw notFound();
      return { row: existing, created: false };
    }
    if (!CAN_CREATE.includes(access.status)) throw closed();
    const [row] = await tx<Row[]>`
      insert into public.contributions (id, project_id, author_id, title, body_text, context, exclude_from_book)
      values (${b.id}, ${access.projectId}, ${user.id}, ${b.title ?? ''}, ${b.bodyText ?? ''},
              ${tx.json((b.context ?? {}) as never)}, ${b.excludeFromBook ?? false})
      returning id, version, visibility, author_id`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: 'contribution.created',
      targetType: 'contribution',
      targetId: b.id,
    });
    return { row: row!, created: true };
  });
  const { id, version, visibility } = result.row;
  return c.json({ id, version, visibility }, result.created ? 201 : 200);
});

async function loadOwn(c: import('hono').Context<Env>, tx: import('postgres').TransactionSql) {
  const cid = c.req.param('cid') ?? '';
  if (!UUID_RE.test(cid)) throw notFound();
  const [row] = await tx<Row[]>`
    select id, version, visibility, author_id from public.contributions
     where id = ${cid} and project_id = ${c.get('access').projectId} for update`;
  // Other people's contributions are never editable, and drafts are not even visible: 404 for both.
  if (!row || row.author_id !== c.get('user').id) throw notFound();
  return row;
}

/** Autosave. Stale version -> 409 (two tabs, or another device). */
contributionRoutes.patch('/v1/projects/:pid/contributions/:cid', async (c) => {
  const { version, ...b } = await parseBody(c, contributionUpdateSchema);
  const access = c.get('access');
  if (!CAN_EDIT.includes(access.status)) throw closed();
  const { sql } = c.get('deps');
  const updated = await sql.begin(async (tx) => {
    const row = await loadOwn(c, tx);
    if (row.version !== version) return { stale: row.version };
    const [u] = await tx<{ id: string; version: number; visibility: string }[]>`
      update public.contributions set
        title = coalesce(${b.title ?? null}, title),
        body_text = coalesce(${b.bodyText ?? null}, body_text),
        context = coalesce(${b.context === undefined ? null : tx.json(b.context as never)}, context),
        exclude_from_book = coalesce(${b.excludeFromBook ?? null}, exclude_from_book),
        version = version + 1
      where id = ${row.id}
      returning id, version, visibility`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'contribution.updated',
      targetType: 'contribution',
      targetId: row.id,
      detail: { fields: Object.keys(b) },
    });
    // Editing after submit changes a source: anything approved from it must be re-approved (rule 8).
    if (row.visibility === 'submitted') {
      await tx`select public.invalidate_dependants(${access.projectId}, 'contribution', ${row.id}, 'contribution edited')`;
    }
    return u!;
  });
  if ('stale' in updated) throw staleVersion({ version: updated.stale });
  return c.json(updated);
});

/** Submit: the organiser and editors can now see it. Needs some text or at least one checked photo or recording. */
contributionRoutes.post('/v1/projects/:pid/contributions/:cid/submit', async (c) => {
  const { version } = await parseBody(c, contributionSubmitSchema);
  const access = c.get('access');
  if (!CAN_EDIT.includes(access.status)) throw closed();
  const { sql } = c.get('deps');
  const result = await sql.begin(async (tx) => {
    const row = await loadOwn(c, tx);
    if (row.version !== version) return { stale: row.version };
    if (row.visibility === 'submitted') return row;
    const [ready] = await tx<{ ok: boolean }[]>`
      select (c.body_text <> '' or exists (
                select 1 from public.assets a where a.contribution_id = c.id and a.status = 'ingested' and a.derived_from is null)) as ok
        from public.contributions c where c.id = ${row.id}`;
    if (!ready?.ok)
      throw new ApiError(
        422,
        'empty_memory',
        'Add a photo, a voice note or a few words before you submit.',
      );
    const [u] = await tx<Row[]>`
      update public.contributions set visibility = 'submitted', submitted_at = now(), version = version + 1
       where id = ${row.id} returning id, version, visibility, author_id`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'contribution.submitted',
      targetType: 'contribution',
      targetId: row.id,
    });
    return u!;
  });
  if ('stale' in result) throw staleVersion({ version: result.stale });
  return c.json({ id: result.id, version: result.version, visibility: result.visibility });
});
