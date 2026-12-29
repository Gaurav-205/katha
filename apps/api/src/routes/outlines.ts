import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { TransactionSql } from 'postgres';
import {
  checkOutline,
  outlineApproveSchema,
  outlineSaveSchema,
  type OutlineEpisode,
  type OutlineKnown,
  type ProjectStatus,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, UUID_RE } from '../lib/errors';
import { limitHeavyJobs } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const outlineRoutes = new Hono<Env>();
for (const path of [
  '/v1/projects/:pid/outline',
  '/v1/projects/:pid/outline/*',
  '/v1/projects/:pid/outlines/*',
]) {
  outlineRoutes.use(path, requireUser, requireAdult, loadProject);
}

const OUTLINE_PROMPT = 'outline.v2';
const OUTLINE_OPEN: ProjectStatus[] = ['FACT_REVIEW', 'OUTLINE_APPROVED', 'CHAPTER_REVIEW'];
const planners = requireActor('organiser', 'editor', 'staff');

/** Ids the outline may use, from the database (never trust the client or the model). */
async function known(tx: TransactionSql, projectId: string): Promise<OutlineKnown> {
  const ids = async (q: Promise<{ id: string }[]>) => new Set((await q).map((r) => r.id));
  const [p] = await tx<
    { episode_count: number }[]
  >`select episode_count from public.projects where id = ${projectId}`;
  return {
    episodeCount: p!.episode_count,
    approvedClaimIds: await ids(
      tx`select id from public.claims where project_id = ${projectId} and status = 'approved'`,
    ),
    allClaimIds: await ids(tx`select id from public.claims where project_id = ${projectId}`),
    peopleIds: await ids(tx`select id from public.people where project_id = ${projectId}`),
    photoIds: await ids(tx`
      select a.id from public.assets a join public.contributions c on c.id = a.contribution_id
       where a.project_id = ${projectId} and a.kind = 'photo' and a.derived_from is null and a.status = 'ingested'
         and c.visibility = 'submitted' and not c.exclude_from_book`),
    segmentIds: await ids(tx`
      select s.id from public.transcript_segments s join public.transcripts t on t.id = s.transcript_id
        join public.contributions c on c.id = t.contribution_id
       where t.project_id = ${projectId} and c.visibility = 'submitted' and not c.exclude_from_book`),
  };
}

/** Ask the worker for a proposal. Re-running with the same approved facts returns the same job. */
outlineRoutes.post('/v1/projects/:pid/outline/propose', planners, limitHeavyJobs, async (c) => {
  const access = c.get('access');
  if (!OUTLINE_OPEN.includes(access.status))
    throw new ApiError(
      422,
      'not_ready',
      'Move the book to "Checking the facts" and approve some facts first.',
    );
  const { sql, textModelId } = c.get('deps');
  const job = await sql.begin(async (tx) => {
    const claims = await tx<{ id: string; version: number }[]>`
      select id, version from public.claims where project_id = ${access.projectId} and status = 'approved' order by id`;
    if (!claims.length)
      throw new ApiError(422, 'no_facts', 'Approve some facts on the timeline first.');
    const fingerprint = createHash('sha256')
      .update(claims.map((x) => `${x.id}:${x.version}`).join(','))
      .digest('hex')
      .slice(0, 16);
    const [j] = await tx<{ id: string; status: string }[]>`
      select id, status from public.enqueue_job(${access.projectId}, 'outline.propose',
        ${`outline.propose:${access.projectId}:${fingerprint}:${OUTLINE_PROMPT}:${textModelId}`}, '{}'::jsonb, 0, ${c.get('user').id})`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'outline.propose_requested',
      targetType: 'job',
      targetId: j!.id,
    });
    return j!;
  });
  return c.json({ job }, 202);
});

async function saveEpisodes(
  tx: TransactionSql,
  projectId: string,
  outlineId: string,
  episodes: OutlineEpisode[],
) {
  for (const [i, e] of episodes.entries()) {
    const [ep] = await tx<{ id: string }[]>`
      insert into public.episodes (outline_id, project_id, position, title, summary) values (${outlineId}, ${projectId}, ${i + 1}, ${e.title}, ${e.summary}) returning id`;
    const items: [string, string[]][] = [
      ['claim', e.claimIds],
      ['person', e.peopleIds],
      ['photo', e.photoAssetIds],
      ['audio_segment', e.audioSegmentIds],
    ];
    for (const [type, ids] of items) {
      for (const [pos, id] of [...new Set(ids)].entries()) {
        await tx`insert into public.episode_items (episode_id, item_type, item_id, position) values (${ep!.id}, ${type}, ${id}, ${pos})`;
      }
    }
  }
}

/**
 * Save the editor's outline as a NEW version (so an approval always points at exactly what was approved).
 * `baseVersion` must be the latest version, otherwise 409. Checks run before anything is saved.
 */
outlineRoutes.put('/v1/projects/:pid/outline', planners, async (c) => {
  const b = await parseBody(c, outlineSaveSchema);
  const access = c.get('access');
  if (!OUTLINE_OPEN.includes(access.status))
    throw new ApiError(
      422,
      'not_ready',
      'The outline can be edited once the facts are being checked.',
    );
  const user = c.get('user');
  const out = await c.get('deps').sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`outline:${access.projectId}`}))`;
    const [latest] = await tx<{ id: string; version: number; status: string }[]>`
      select id, version, status from public.outlines where project_id = ${access.projectId} order by version desc limit 1`;
    if ((latest?.version ?? 0) !== b.baseVersion) {
      throw new ApiError(
        409,
        'version_conflict',
        'Someone saved a newer outline while you were editing. Reload to see it, then make your changes again.',
        { current: latest?.version ?? 0 },
      );
    }
    const { problems, gaps } = checkOutline(b.episodes, await known(tx, access.projectId));
    if (problems.length) throw new ApiError(422, 'outline_invalid', problems[0]!, { problems });
    await tx`update public.outlines set status = 'superseded' where project_id = ${access.projectId} and status = 'draft'`;
    const [o] = await tx<{ id: string; version: number }[]>`
      insert into public.outlines (project_id, version, ordering) values (${access.projectId}, ${b.baseVersion + 1}, ${b.ordering}) returning id, version`;
    await saveEpisodes(tx, access.projectId, o!.id, b.episodes);
    for (const g of b.gaps) {
      const users = await tx<
        { uid: string | null }[]
      >`select linked_user_id as uid from public.people where project_id = ${access.projectId} and id = any(${g.askPersonIds}::uuid[])`;
      const targets = users.map((u) => u.uid).filter(Boolean);
      for (const uid of targets.length ? targets : [null]) {
        await tx`insert into public.questions (project_id, asked_to, text) values (${access.projectId}, ${uid}, ${g.question})`;
      }
    }
    if (latest?.status === 'approved') {
      // The approved version stays on record, but anything built from it must be approved again (rule 8).
      await tx`select public.invalidate_dependants(${access.projectId}, 'outline', ${latest.id}, 'outline changed after approval')`;
    }
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: 'outline.saved',
      targetType: 'outline',
      targetId: o!.id,
      detail: { version: o!.version },
    });
    return { ...o!, gaps, needsApproval: true };
  });
  return c.json(out, 201);
});

/** Organiser approves one exact outline version. The book moves to OUTLINE_APPROVED the first time. */
outlineRoutes.post('/v1/projects/:pid/outlines/:oid/approve', async (c) => {
  const { version } = await parseBody(c, outlineApproveSchema);
  const oid = c.req.param('oid');
  if (!UUID_RE.test(oid)) throw notFound();
  const access = c.get('access');
  if (!access.actors.includes('organiser'))
    throw forbidden('Only the organiser approves the outline.');
  const user = c.get('user');
  const out = await c.get('deps').sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`outline:${access.projectId}`}))`;
    const [o] = await tx<{ id: string; version: number; status: string }[]>`
      select id, version, status from public.outlines where id = ${oid} and project_id = ${access.projectId}`;
    if (!o) throw notFound();
    const [latest] = await tx<
      { version: number }[]
    >`select max(version) as version from public.outlines where project_id = ${access.projectId}`;
    if (o.version !== version || o.version !== latest!.version) {
      throw new ApiError(
        409,
        'version_conflict',
        'This is not the latest outline. Reload and approve the newest version.',
      );
    }
    if (o.status !== 'draft')
      throw new ApiError(409, 'not_draft', 'This outline version is already approved.');
    const episodes = await tx<
      { title: string; summary: string; items: { t: string; id: string }[] }[]
    >`
      select e.title, e.summary, coalesce(json_agg(json_build_object('t', i.item_type, 'id', i.item_id)) filter (where i.item_id is not null), '[]') as items
        from public.episodes e left join public.episode_items i on i.episode_id = e.id
       where e.outline_id = ${o.id} group by e.id order by e.position`;
    const asEpisodes: OutlineEpisode[] = episodes.map((e) => {
      const of = (t: string) => e.items.filter((x) => x.t === t).map((x) => x.id);
      return {
        title: e.title,
        summary: e.summary,
        claimIds: of('claim'),
        peopleIds: of('person'),
        photoAssetIds: of('photo'),
        audioSegmentIds: of('audio_segment'),
      };
    });
    // Facts may have changed since the outline was saved.
    const { problems } = checkOutline(asEpisodes, await known(tx, access.projectId));
    if (problems.length) throw new ApiError(422, 'outline_invalid', problems[0]!, { problems });
    await tx`update public.outlines set status = 'superseded' where project_id = ${access.projectId} and status = 'approved'`;
    await tx`update public.outlines set status = 'approved', approved_by = ${user.id}, approved_at = now() where id = ${o.id}`;
    if (access.status === 'FACT_REVIEW') {
      await tx`update public.projects set status = 'OUTLINE_APPROVED', version = version + 1 where id = ${access.projectId} and status = 'FACT_REVIEW'`;
      await audit(tx, {
        projectId: access.projectId,
        actorId: user.id,
        action: 'project.transitioned',
        targetType: 'project',
        targetId: access.projectId,
        detail: { from: 'FACT_REVIEW', to: 'OUTLINE_APPROVED', via: 'outline_approved' },
      });
    }
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: 'outline.approved',
      targetType: 'outline',
      targetId: o.id,
      detail: { version: o.version },
    });
    return { id: o.id, version: o.version, status: 'approved' };
  });
  return c.json(out);
});
