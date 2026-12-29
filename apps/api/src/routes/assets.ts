import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import {
  UPLOAD_URL_TTL_SECONDS,
  uploadCompleteSchema,
  uploadRequestSchema,
  VIEW_URL_TTL_SECONDS,
} from '@storybook/shared';
import { actAs } from '../lib/as-user';
import { audit } from '../lib/audit';
import { ApiError, notFound, UUID_RE } from '../lib/errors';
import { parseBody } from '../lib/validate';
import { rateLimitPerUser } from '../lib/rate-limit';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject } from '../middleware/project';
import type { Env } from '../deps';

export const assetRoutes = new Hono<Env>();
// 60 upload requests a minute per person covers a big photo batch while stopping runaway clients (M11).
assetRoutes.use(
  '/v1/projects/:pid/uploads',
  requireUser,
  requireAdult,
  rateLimitPerUser('upload', 60, 60),
  loadProject,
);
assetRoutes.use('/v1/projects/:pid/assets/*', requireUser, requireAdult, loadProject);

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

/** Step 1 of an upload: an asset row in `pending_upload` and a presigned PUT for one random key. */
assetRoutes.post('/v1/projects/:pid/uploads', async (c) => {
  const b = await parseBody(c, uploadRequestSchema);
  const access = c.get('access');
  const user = c.get('user');
  const deps = c.get('deps');
  const mime = b.mimeType.split(';')[0]!;
  const assetId = randomUUID();
  // Keys never contain names or emails (architecture.md).
  const key = `projects/${access.projectId}/${assetId}/original.${EXT[mime] ?? 'bin'}`;
  await deps.sql.begin(async (tx) => {
    const [own] = await tx`
      select 1 from public.contributions where id = ${b.contributionId} and project_id = ${access.projectId} and author_id = ${user.id}`;
    if (!own) throw notFound();
    await tx`
      insert into public.assets (id, project_id, contribution_id, uploaded_by, kind, storage_key, mime_type, byte_size)
      values (${assetId}, ${access.projectId}, ${b.contributionId}, ${user.id}, ${b.kind}, ${key}, ${mime}, ${b.byteSize})`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: 'asset.upload_requested',
      targetType: 'asset',
      targetId: assetId,
      detail: { kind: b.kind, byteSize: b.byteSize },
    });
  });
  const put = await deps.store.presignPut(key, mime, b.byteSize, UPLOAD_URL_TTL_SECONDS);
  return c.json(
    {
      assetId,
      upload: {
        url: put.url,
        method: 'PUT',
        headers: { 'Content-Type': mime },
        expiresAt: put.expiresAt,
      },
    },
    201,
  );
});

interface AssetRow {
  id: string;
  storage_key: string;
  mime_type: string;
  byte_size: number;
  status: string;
  uploaded_by: string | null;
}

async function loadOwnAsset(c: import('hono').Context<Env>) {
  const aid = c.req.param('aid') ?? '';
  if (!UUID_RE.test(aid)) throw notFound();
  const [a] = await c.get('deps').sql<AssetRow[]>`
    select id, storage_key, mime_type, byte_size, status, uploaded_by from public.assets
     where id = ${aid} and project_id = ${c.get('access').projectId}`;
  if (!a || a.uploaded_by !== c.get('user').id) throw notFound();
  return a;
}

/** Retry after an interrupted upload: a fresh link for the same asset, so no second asset or contribution appears. */
assetRoutes.post('/v1/projects/:pid/assets/:aid/upload-url', async (c) => {
  const a = await loadOwnAsset(c);
  if (a.status !== 'pending_upload')
    throw new ApiError(409, 'not_pending', 'This file has already been received.');
  const put = await c
    .get('deps')
    .store.presignPut(a.storage_key, a.mime_type, Number(a.byte_size), UPLOAD_URL_TTL_SECONDS);
  return c.json({
    upload: {
      url: put.url,
      method: 'PUT',
      headers: { 'Content-Type': a.mime_type },
      expiresAt: put.expiresAt,
    },
  });
});

/** Step 2: the browser reports the SHA-256 it computed. The worker checks size, real type and hash (asset.verify). */
assetRoutes.post('/v1/projects/:pid/assets/:aid/complete', async (c) => {
  const { sha256 } = await parseBody(c, uploadCompleteSchema);
  const a = await loadOwnAsset(c);
  if (a.status === 'ingested') return c.json({ status: 'ingested' });
  if (a.status !== 'pending_upload')
    throw new ApiError(409, 'not_pending', 'This file was not accepted. Please upload it again.');
  const access = c.get('access');
  const { sql } = c.get('deps');
  const job = await sql.begin(async (tx) => {
    const [j] = await tx<{ id: string; status: string }[]>`
      select id, status from public.enqueue_job(${access.projectId}, 'asset.verify', ${`asset.verify:${a.id}:${sha256}`},
        ${tx.json({ assetId: a.id, sha256 } as never)}, 0, ${c.get('user').id})`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'asset.upload_completed',
      targetType: 'asset',
      targetId: a.id,
    });
    return j!;
  });
  return c.json({ status: 'checking', jobId: job.id }, 202);
});

/** Remove a file from your memory (e.g. re-record). The stored file goes with the worker's next sweep (asset.delete). */
assetRoutes.delete('/v1/projects/:pid/assets/:aid', async (c) => {
  const a = await loadOwnAsset(c);
  const access = c.get('access');
  const { sql } = c.get('deps');
  await sql.begin(async (tx) => {
    await tx`update public.assets set status = 'deleted' where id = ${a.id} or derived_from = ${a.id}`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'asset.deleted',
      targetType: 'asset',
      targetId: a.id,
    });
    await tx`select public.invalidate_dependants(${access.projectId}, 'asset', ${a.id}, 'asset removed')`;
  });
  return c.json({ ok: true });
});

/** Short-lived view links, only after the same visibility check RLS uses (drafts stay private). */
assetRoutes.get('/v1/projects/:pid/assets/:aid/url', async (c) => {
  const aid = c.req.param('aid');
  if (!UUID_RE.test(aid)) throw notFound();
  const deps = c.get('deps');
  const { projectId } = c.get('access');
  const rows = await deps.sql.begin(async (tx) => {
    await actAs(tx, c.get('user'));
    const found = await tx<{ id: string; storage_key: string; derived: boolean }[]>`
      select a.id, a.storage_key, a.derived_from is not null as derived
        from public.assets a
       where a.project_id = ${projectId} and a.status = 'ingested'
         and (a.id = ${aid} or a.derived_from = ${aid})
         and public.can_see_asset(${aid})`;
    // Staff can open files of books they are not part of; leave a trace each time.
    if (found.length && !c.get('access').role)
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'staff.file_opened',
        targetType: 'asset',
        targetId: aid,
      });
    return found;
  });
  const original = rows.find((r) => r.id === aid);
  if (!original) throw notFound();
  const preview = rows.find((r) => r.derived);
  const [o, p] = await Promise.all([
    deps.store.presignGet(original.storage_key, VIEW_URL_TTL_SECONDS),
    preview ? deps.store.presignGet(preview.storage_key, VIEW_URL_TTL_SECONDS) : null,
  ]);
  c.header('Cache-Control', 'private, no-store');
  return c.json({ original: o.url, preview: p?.url ?? null, expiresAt: o.expiresAt });
});
