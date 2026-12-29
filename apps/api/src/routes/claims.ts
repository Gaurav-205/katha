import { Hono } from 'hono';
import {
  claimApproveSchema,
  claimMergeSchema,
  claimResolveSchema,
  claimUpdateSchema,
  questionAnswerSchema,
  type ProjectStatus,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, staleVersion, UUID_RE } from '../lib/errors';
import { limitHeavyJobs } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const claimRoutes = new Hono<Env>();
for (const path of [
  '/v1/projects/:pid/extract',
  '/v1/projects/:pid/claims/*',
  '/v1/projects/:pid/person-suggestions/*',
  '/v1/projects/:pid/questions/*',
]) {
  claimRoutes.use(path, requireUser, requireAdult, loadProject);
}

const EXTRACT_PROMPT = 'extract-claims.v2';
const FACTS_OPEN: ProjectStatus[] = ['COLLECTING', 'FACT_REVIEW'];
const editorsOnly = requireActor('editor', 'staff');

/** Queue claim extraction for every submitted memory (once per memory version, prompt and model). */
claimRoutes.post(
  '/v1/projects/:pid/extract',
  requireActor('organiser', 'editor', 'staff'),
  limitHeavyJobs,
  async (c) => {
    const access = c.get('access');
    if (!FACTS_OPEN.includes(access.status))
      throw new ApiError(
        422,
        'facts_closed',
        'Facts can only be extracted while collecting or checking facts.',
      );
    const { sql, textModelId } = c.get('deps');
    const user = c.get('user');
    const jobs = await sql.begin(async (tx) => {
      const rows = await tx<{ id: string; version: number }[]>`
      select id, version from public.contributions
       where project_id = ${access.projectId} and visibility = 'submitted' and not exclude_from_book
       order by submitted_at, id`;
      const out = [];
      for (const r of rows) {
        const [j] = await tx<{ id: string; status: string }[]>`
        select id, status from public.enqueue_job(${access.projectId}, 'extract.claims',
          ${`extract.claims:${r.id}:v${r.version}:${EXTRACT_PROMPT}:${textModelId}`}, ${tx.json({ contributionId: r.id })}, 0, ${user.id})`;
        out.push(j!);
      }
      await audit(tx, {
        projectId: access.projectId,
        actorId: user.id,
        action: 'claims.extract_requested',
        detail: { contributions: rows.length },
      });
      return out;
    });
    return c.json({ jobs }, 202);
  },
);

interface ClaimRow {
  id: string;
  version: number;
  status: string;
}

async function lockClaim(
  c: import('hono').Context<Env>,
  tx: import('postgres').TransactionSql,
  id = c.req.param('cid') ?? '',
) {
  if (!UUID_RE.test(id)) throw notFound();
  const [row] = await tx<ClaimRow[]>`
    select id, version, status from public.claims where id = ${id} and project_id = ${c.get('access').projectId} for update`;
  if (!row) throw notFound();
  return row;
}

/** Every claim change is a source change for anything approved from it (rule 8). */
const changed = async (
  tx: import('postgres').TransactionSql,
  projectId: string,
  claimId: string,
  reason: string,
) => tx`select public.invalidate_dependants(${projectId}, 'claim', ${claimId}, ${reason})`;

claimRoutes.patch('/v1/projects/:pid/claims/:cid', editorsOnly, async (c) => {
  const { version, ...b } = await parseBody(c, claimUpdateSchema);
  const { projectId } = c.get('access');
  const { sql } = c.get('deps');
  const r = await sql.begin(async (tx) => {
    const row = await lockClaim(c, tx);
    if (row.version !== version) return { stale: row.version };
    const [u] = await tx<ClaimRow[]>`
      update public.claims set
        statement = coalesce(${b.statement ?? null}, statement),
        type = coalesce(${b.type ?? null}::public.claim_type, type),
        date_text = coalesce(${b.dateText ?? null}, date_text),
        date_start = case when ${'dateStart' in b} then ${b.dateStart ?? null}::date else date_start end,
        date_end = case when ${'dateEnd' in b} then ${b.dateEnd ?? null}::date else date_end end,
        date_precision = coalesce(${b.datePrecision ?? null}::public.date_precision, date_precision),
        location = coalesce(${b.location ?? null}, location),
        version = version + 1
      where id = ${row.id} returning id, version, status`;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'claim.updated',
      targetType: 'claim',
      targetId: row.id,
      detail: { fields: Object.keys(b) },
    });
    await changed(tx, projectId, row.id, 'claim edited');
    return u!;
  });
  if ('stale' in r) throw staleVersion({ version: r.stale });
  return c.json(r);
});

/** Approve an uncontested claim. Disputed and metadata-dated claims need a resolution instead. */
claimRoutes.post('/v1/projects/:pid/claims/:cid/approve', editorsOnly, async (c) => {
  const { version } = await parseBody(c, claimApproveSchema);
  const { projectId } = c.get('access');
  const r = await c.get('deps').sql.begin(async (tx) => {
    const row = await lockClaim(c, tx);
    if (row.version !== version) return { stale: row.version };
    if (!['contributor_reported', 'corroborated'].includes(row.status)) {
      throw new ApiError(
        422,
        'needs_resolution',
        'This claim is disputed or its date came only from a file. Resolve it instead.',
      );
    }
    const [u] = await tx<ClaimRow[]>`
      update public.claims set status = 'approved', resolved_by = ${c.get('user').id}, resolved_at = now(), version = version + 1
       where id = ${row.id} returning id, version, status`;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'claim.approved',
      targetType: 'claim',
      targetId: row.id,
    });
    return u!;
  });
  if ('stale' in r) throw staleVersion({ version: r.stale });
  return c.json(r);
});

/** Record how a disputed or uncertain claim was settled, and who decided (screen 4). */
claimRoutes.post('/v1/projects/:pid/claims/:cid/resolve', editorsOnly, async (c) => {
  const b = await parseBody(c, claimResolveSchema);
  const { projectId } = c.get('access');
  const user = c.get('user');
  const r = await c.get('deps').sql.begin(async (tx) => {
    const row = await lockClaim(c, tx);
    if (row.version !== b.version) return { stale: row.version };
    let date: {
      text: string;
      start: string | null;
      end: string | null;
      precision: string;
      location?: string;
    } | null = null;
    if (b.resolution === 'single_account') {
      const [src] = await tx<{ account: Record<string, string | null> }[]>`
        select account from public.claim_sources where id = ${b.keepSourceId!} and claim_id = ${row.id}`;
      if (!src)
        throw new ApiError(422, 'unknown_source', 'That account is not part of this claim.');
      const a = src.account;
      if (a.dateText !== undefined)
        date = {
          text: a.dateText ?? '',
          start: a.dateStart ?? null,
          end: a.dateEnd ?? null,
          precision: a.dateStart ? 'month' : 'unknown',
          location: a.location ?? undefined,
        };
    }
    if (b.resolution === 'approximate')
      date = {
        text: b.dateText!,
        start: b.dateStart ?? null,
        end: b.dateEnd ?? null,
        precision: b.datePrecision ?? 'season',
      };
    const status = b.resolution === 'excluded' ? 'excluded' : 'approved';
    const [u] = await tx<ClaimRow[]>`
      update public.claims set
        status = ${status}, resolution = ${b.resolution}, resolution_note = ${b.note},
        resolved_by = ${user.id}, resolved_at = now(),
        date_text = coalesce(${date?.text ?? null}, date_text),
        date_start = case when ${!!date} then ${date?.start ?? null}::date else date_start end,
        date_end = case when ${!!date} then ${date?.end ?? null}::date else date_end end,
        date_precision = coalesce(${date?.precision ?? null}::public.date_precision, date_precision),
        date_from_metadata_only = case when ${!!date} then false else date_from_metadata_only end,
        location = coalesce(${date?.location ?? null}, location),
        version = version + 1
      where id = ${row.id} returning id, version, status`;
    await tx`update public.questions set status = 'dismissed' where claim_id = ${row.id} and status = 'open'`;
    await audit(tx, {
      projectId,
      actorId: user.id,
      action: 'claim.resolved',
      targetType: 'claim',
      targetId: row.id,
      detail: { resolution: b.resolution },
    });
    await changed(tx, projectId, row.id, `claim resolved: ${b.resolution}`);
    return u!;
  });
  if ('stale' in r) throw staleVersion({ version: r.stale });
  return c.json(r);
});

/** Merge a duplicate into this claim. Two different authors telling it makes it corroborated (an editor confirmed the match). */
claimRoutes.post('/v1/projects/:pid/claims/:cid/merge', editorsOnly, async (c) => {
  const b = await parseBody(c, claimMergeSchema);
  const { projectId } = c.get('access');
  const r = await c.get('deps').sql.begin(async (tx) => {
    const keep = await lockClaim(c, tx);
    if (keep.version !== b.version) return { stale: keep.version };
    if (b.otherClaimId === keep.id)
      throw new ApiError(422, 'same_claim', 'Choose a different claim to merge.');
    const other = await lockClaim(c, tx, b.otherClaimId);
    await tx`update public.claim_sources set claim_id = ${keep.id} where claim_id = ${other.id}`;
    await tx`insert into public.claim_people (claim_id, person_id) select ${keep.id}, person_id from public.claim_people where claim_id = ${other.id} on conflict do nothing`;
    await tx`update public.questions set claim_id = ${keep.id} where claim_id = ${other.id}`;
    await tx`delete from public.claims where id = ${other.id}`;
    const [authors] = await tx<{ n: number }[]>`
      select count(distinct coalesce(sc.author_id, tc.author_id, ac.author_id))::int as n
        from public.claim_sources s
        left join public.contributions sc on sc.id = s.contribution_id
        left join public.transcript_segments ts on ts.id = s.transcript_segment_id
        left join public.transcripts t on t.id = ts.transcript_id
        left join public.contributions tc on tc.id = t.contribution_id
        left join public.assets a on a.id = s.asset_id
        left join public.contributions ac on ac.id = a.contribution_id
       where s.claim_id = ${keep.id}`;
    const disputed = keep.status === 'disputed' || other.status === 'disputed';
    const [u] = await tx<ClaimRow[]>`
      update public.claims set
        status = case when ${disputed} then 'disputed'::public.claim_status
                      when ${authors!.n >= 2} and status = 'contributor_reported' then 'corroborated'::public.claim_status
                      else status end,
        version = version + 1
      where id = ${keep.id} returning id, version, status`;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'claim.merged',
      targetType: 'claim',
      targetId: keep.id,
      detail: { merged: other.id },
    });
    await changed(tx, projectId, keep.id, 'claims merged');
    await changed(tx, projectId, other.id, 'claim merged into another');
    return u!;
  });
  if ('stale' in r) throw staleVersion({ version: r.stale });
  return c.json(r);
});

/** Suggested new people (from extraction) become real "people in the story" only when someone accepts them. */
claimRoutes.post(
  '/v1/projects/:pid/person-suggestions/:sid/:decision{accept|ignore}',
  requireActor('organiser', 'editor', 'staff'),
  async (c) => {
    const sid = c.req.param('sid');
    if (!UUID_RE.test(sid)) throw notFound();
    const accept = c.req.param('decision') === 'accept';
    const { projectId } = c.get('access');
    const user = c.get('user');
    const out = await c.get('deps').sql.begin(async (tx) => {
      const [s] = await tx<{ id: string; name: string; context: string; status: string }[]>`
      select id, name, context, status from public.person_suggestions where id = ${sid} and project_id = ${projectId} for update`;
      if (!s) throw notFound();
      if (s.status !== 'pending')
        throw new ApiError(409, 'already_decided', 'Someone already decided on this suggestion.');
      let personId: string | null = null;
      if (accept) {
        const [p] = await tx<{ id: string }[]>`
        insert into public.people (project_id, display_name, relationship_context) values (${projectId}, ${s.name}, ${s.context}) returning id`;
        personId = p!.id;
      }
      await tx`update public.person_suggestions set status = ${accept ? 'accepted' : 'ignored'}, person_id = ${personId},
              decided_by = ${user.id}, decided_at = now() where id = ${s.id}`;
      await audit(tx, {
        projectId,
        actorId: user.id,
        action: accept ? 'person_suggestion.accepted' : 'person_suggestion.ignored',
        targetType: 'person_suggestion',
        targetId: s.id,
      });
      return { personId };
    });
    return c.json(out);
  },
);

/** Contributors answer questions asked to them. */
claimRoutes.post('/v1/projects/:pid/questions/:qid/answer', async (c) => {
  const { answer } = await parseBody(c, questionAnswerSchema);
  const qid = c.req.param('qid');
  if (!UUID_RE.test(qid)) throw notFound();
  const { projectId } = c.get('access');
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const [q] = await tx<{ id: string; asked_to: string | null; status: string }[]>`
      select id, asked_to, status from public.questions where id = ${qid} and project_id = ${projectId} for update`;
    if (!q) throw notFound();
    if (q.asked_to !== user.id) throw forbidden('This question was asked to someone else.');
    if (q.status !== 'open')
      throw new ApiError(409, 'closed', 'This question has already been settled.');
    await tx`update public.questions set answer = ${answer}, status = 'answered', answered_at = now() where id = ${q.id}`;
    await audit(tx, {
      projectId,
      actorId: user.id,
      action: 'question.answered',
      targetType: 'question',
      targetId: q.id,
    });
  });
  return c.json({ ok: true });
});
