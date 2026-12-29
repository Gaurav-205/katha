import { Hono } from 'hono';
import { z } from 'zod';
import { buildEditionSnapshot, printSpecOf } from '@storybook/shared/edition';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, UUID_RE } from '../lib/errors';
import { limitHeavyJobs } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const editionRoutes = new Hono<Env>();
for (const path of [
  '/v1/projects/:pid/editions',
  '/v1/projects/:pid/editions/*',
  '/v1/projects/:pid/consents/*',
]) {
  editionRoutes.use(path, requireUser, requireAdult, loadProject);
}
const versionBody = z.object({ version: z.number().int().positive() });

interface EditionRow {
  id: string;
  version: number;
  status: string;
  snapshot: { refs: { type: string; id: string }[] };
  invalidated_reason: string | null;
}

/** Freeze what the book is made of now as a candidate edition (screen 7). Blockers are recorded with it. */
editionRoutes.post(
  '/v1/projects/:pid/editions',
  requireActor('organiser', 'editor', 'staff'),
  async (c) => {
    const { projectId } = c.get('access');
    const user = c.get('user');
    const out = await c.get('deps').sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`edition:${projectId}`}))`;
      const snap = await buildEditionSnapshot(tx, projectId);
      if (!snap) throw new ApiError(422, 'no_outline', 'Approve the outline first.');
      const [p] = await tx<
        { theme_id: string; theme_version: number }[]
      >`select theme_id, theme_version from public.projects where id = ${projectId}`;
      const [{ next }] = (await tx<
        { next: number }[]
      >`select coalesce(max(version), 0) + 1 as next from public.editions where project_id = ${projectId}`) as unknown as [
        { next: number },
      ];
      await tx`update public.editions set status = 'superseded' where project_id = ${projectId} and status = 'candidate'`;
      const [e] = await tx<{ id: string; version: number; status: string }[]>`
      insert into public.editions (project_id, version, status, theme_id, theme_version, print_spec, snapshot)
      values (${projectId}, ${next}, 'candidate', ${p!.theme_id}, ${p!.theme_version}, ${tx.json(printSpecOf() as never)}, ${tx.json(snap as never)})
      returning id, version, status`;
      await audit(tx, {
        projectId,
        actorId: user.id,
        action: 'edition.created',
        targetType: 'edition',
        targetId: e!.id,
        detail: { blockers: snap.blockers.length },
      });
      return { ...e!, blockers: snap.blockers };
    });
    return c.json(out, 201);
  },
);

/** Live blockers: what the snapshot recorded plus anything that changed since (an invalidated edition says why). */
editionRoutes.get('/v1/projects/:pid/editions/:eid/blockers', async (c) => {
  const eid = c.req.param('eid');
  if (!UUID_RE.test(eid)) throw notFound();
  const { projectId } = c.get('access');
  const { sql } = c.get('deps');
  const [e] = await sql<
    EditionRow[]
  >`select id, version, status, snapshot, invalidated_reason from public.editions where id = ${eid} and project_id = ${projectId}`;
  if (!e) throw notFound();
  const now = await buildEditionSnapshot(sql, projectId);
  const blockers = [
    ...(now?.blockers ?? [{ kind: 'no_outline', message: 'The outline is no longer approved.' }]),
  ];
  if (e.status === 'invalidated')
    blockers.unshift({
      kind: 'invalidated' as never,
      message: `Something in this edition changed: ${e.invalidated_reason}. Create a new candidate.`,
    });
  return c.json({ status: e.status, blockers });
});

/** Organiser approves only when nothing blocks. The book moves to APPROVED_EDITION (payment never does this). */
editionRoutes.post('/v1/projects/:pid/editions/:eid/approve', async (c) => {
  const eid = c.req.param('eid');
  if (!UUID_RE.test(eid)) throw notFound();
  const { version } = await parseBody(c, versionBody);
  const access = c.get('access');
  if (!access.actors.includes('organiser'))
    throw forbidden('Only the organiser approves the edition.');
  const user = c.get('user');
  const out = await c.get('deps').sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`edition:${access.projectId}`}))`;
    const [e] = await tx<
      EditionRow[]
    >`select id, version, status, snapshot, invalidated_reason from public.editions where id = ${eid} and project_id = ${access.projectId} for update`;
    if (!e) throw notFound();
    if (e.version !== version)
      throw new ApiError(409, 'version_conflict', 'A newer candidate exists. Reload.');
    if (e.status !== 'candidate')
      throw new ApiError(
        409,
        'not_candidate',
        e.status === 'invalidated'
          ? `This edition was invalidated: ${e.invalidated_reason}`
          : `This edition is ${e.status}.`,
      );
    const now = await buildEditionSnapshot(tx, access.projectId);
    if (!now || now.blockers.length)
      throw new ApiError(422, 'blocked', 'This edition cannot be approved yet.', {
        blockers: now?.blockers ?? [],
      });
    // The snapshot must still be exactly what is approved now.
    const key = (r: { type: string; id: string }) => `${r.type}:${r.id}`;
    const was = new Set(e.snapshot.refs.map(key));
    if (now.refs.length !== was.size || now.refs.some((r) => !was.has(key(r)))) {
      throw new ApiError(
        409,
        'snapshot_changed',
        'The book changed since this candidate was made. Create a new candidate.',
      );
    }
    await tx`update public.editions set status = 'superseded' where project_id = ${access.projectId} and status = 'approved'`;
    await tx`update public.editions set status = 'approved', approved_by = ${user.id}, approved_at = now() where id = ${e.id}`;
    for (const [from, to] of [
      ['CHAPTER_REVIEW', 'PROOF_REVIEW'],
      ['PROOF_REVIEW', 'APPROVED_EDITION'],
    ] as const) {
      const moved =
        await tx`update public.projects set status = ${to}, version = version + 1 where id = ${access.projectId} and status = ${from} returning id`;
      if (moved.length)
        await audit(tx, {
          projectId: access.projectId,
          actorId: user.id,
          action: 'project.transitioned',
          targetType: 'project',
          targetId: access.projectId,
          detail: { from, to, via: 'edition_approved' },
        });
    }
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: 'edition.approved',
      targetType: 'edition',
      targetId: e.id,
      detail: { version: e.version },
    });
    return { id: e.id, version: e.version, status: 'approved' };
  });
  return c.json(out);
});

/** Production: build the package. Only an approved (not invalidated) edition exports. */
editionRoutes.post(
  '/v1/projects/:pid/editions/:eid/export',
  requireActor('staff'),
  limitHeavyJobs,
  async (c) => {
    const eid = c.req.param('eid');
    if (!UUID_RE.test(eid)) throw notFound();
    const { projectId } = c.get('access');
    const job = await c.get('deps').sql.begin(async (tx) => {
      const [e] = await tx<
        EditionRow[]
      >`select id, version, status, snapshot, invalidated_reason from public.editions where id = ${eid} and project_id = ${projectId}`;
      if (!e) throw notFound();
      if (e.status !== 'approved')
        throw new ApiError(
          422,
          'not_approved',
          e.status === 'invalidated'
            ? `Export refused: this edition was invalidated (${e.invalidated_reason}).`
            : 'Only an approved edition can be exported.',
        );
      const [j] = await tx<{ id: string; status: string }[]>`
      select id, status from public.enqueue_job(${projectId}, 'edition.export', ${`edition.export:${e.id}`}, ${tx.json({ editionId: e.id })}, 0, ${c.get('user').id})`;
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'edition.export_requested',
        targetType: 'edition',
        targetId: e.id,
      });
      return j!;
    });
    return c.json({ job }, 202);
  },
);

/** A person withdraws a consent they gave (e.g. their voice). Anything approved with it is invalidated. */
editionRoutes.post('/v1/projects/:pid/consents/:cid/withdraw', async (c) => {
  const cid = c.req.param('cid');
  if (!UUID_RE.test(cid)) throw notFound();
  const { projectId } = c.get('access');
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const [k] = await tx<
      {
        id: string;
        user_id: string;
        target_type: string;
        target_id: string;
        withdrawn_at: Date | null;
      }[]
    >`
      select id, user_id, target_type, target_id, withdrawn_at from public.consents where id = ${cid} and project_id = ${projectId} for update`;
    if (!k || k.user_id !== user.id) throw notFound();
    if (k.withdrawn_at) return;
    await tx`update public.consents set withdrawn_at = now() where id = ${k.id}`;
    if (k.target_type === 'audio_track')
      await tx`update public.audio_tracks set status = 'rejected' where id = ${k.target_id}`;
    await tx`select public.invalidate_dependants(${projectId}, ${k.target_type}, ${k.target_id}, 'consent withdrawn')`;
    await audit(tx, {
      projectId,
      actorId: user.id,
      action: 'consent.withdrawn',
      targetType: k.target_type,
      targetId: k.target_id,
    });
  });
  return c.json({ ok: true });
});
