import { Hono } from 'hono';
import {
  checkChapter,
  commentSchema,
  revisionSaveSchema,
  revisionStatusSchema,
  reviewSchema,
  type Passage,
  type ProjectStatus,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { loadEpisodeForCheck } from '../lib/episode';
import { ApiError, notFound, UUID_RE } from '../lib/errors';
import { limitHeavyJobs } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const chapterRoutes = new Hono<Env>();
for (const path of [
  '/v1/projects/:pid/chapters/*',
  '/v1/projects/:pid/reviews',
  '/v1/projects/:pid/reviews/*',
  '/v1/projects/:pid/comments',
  '/v1/projects/:pid/blockers',
]) {
  chapterRoutes.use(path, requireUser, requireAdult, loadProject);
}

const DRAFT_PROMPT = 'chapter-draft.v2';
const MAX_WORDS = 400;
const CHAPTERS_OPEN: ProjectStatus[] = ['OUTLINE_APPROVED', 'CHAPTER_REVIEW', 'PROOF_REVIEW'];
const editors = requireActor('editor', 'staff');
const eidParam = (c: import('hono').Context<Env>) => {
  const eid = c.req.param('eid') ?? '';
  if (!UUID_RE.test(eid)) throw notFound();
  return eid;
};

/** Queue a draft. One generation credit is reserved now and refunded if the job finally fails (rule 6). */
chapterRoutes.post('/v1/projects/:pid/chapters/:eid/draft', editors, limitHeavyJobs, async (c) => {
  const eid = eidParam(c);
  const access = c.get('access');
  if (!CHAPTERS_OPEN.includes(access.status))
    throw new ApiError(422, 'not_ready', 'Chapters can be drafted once the outline is approved.');
  const { sql, textModelId } = c.get('deps');
  const fresh = c.req.query('fresh') === '1';
  try {
    const job = await sql.begin(async (tx) => {
      const ep = await loadEpisodeForCheck(tx, access.projectId, eid);
      if (!ep) throw notFound();
      const facts = [...ep.claims.keys()].sort().join(',');
      const key = `chapter.draft:${eid}:${facts}:${DRAFT_PROMPT}:${textModelId}${fresh ? `:${Date.now()}` : ''}`;
      const [j] = await tx<{ id: string; status: string }[]>`
        select id, status from public.enqueue_job(${access.projectId}, 'chapter.draft', ${key}, ${tx.json({ episodeId: eid })}, 1, ${c.get('user').id})`;
      await audit(tx, {
        projectId: access.projectId,
        actorId: c.get('user').id,
        action: 'chapter.draft_requested',
        targetType: 'episode',
        targetId: eid,
      });
      return j!;
    });
    return c.json({ job }, 202);
  } catch (e) {
    if (e instanceof Error && e.message.includes('insufficient_credits')) {
      throw new ApiError(
        422,
        'no_credits',
        'This book has used all its drafting credits. Edit the chapter by hand, or ask the StoryBook team.',
      );
    }
    throw e;
  }
});

interface RevisionRow {
  id: string;
  version: number;
  title: string;
  passages: Passage[];
  status: string;
  check_results: { highCount: number; modelChecked: boolean } | null;
}

/**
 * Save an editor's revision as a new version. Two editors from the same base: the second gets 409 with the latest
 * revision, so the screen can show both and let them reconcile. Links are enforced here, not by the model.
 */
chapterRoutes.post('/v1/projects/:pid/chapters/:eid/revisions', editors, async (c) => {
  const eid = eidParam(c);
  const b = await parseBody(c, revisionSaveSchema);
  const access = c.get('access');
  const user = c.get('user');
  const { sql } = c.get('deps');
  const out = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`chapter:${eid}`}))`;
    const ep = await loadEpisodeForCheck(tx, access.projectId, eid);
    if (!ep) throw notFound();
    const [latest] = await tx<RevisionRow[]>`
      select id, version, title, passages, status, check_results from public.chapter_revisions where episode_id = ${eid} order by version desc limit 1`;
    if ((latest?.version ?? 0) !== b.baseVersion) {
      throw new ApiError(
        409,
        'version_conflict',
        'Someone saved this chapter while you were editing. Compare your text with theirs, then save again.',
        {
          current: latest
            ? { version: latest.version, title: latest.title, passages: latest.passages }
            : null,
        },
      );
    }
    const issues = checkChapter(b.passages, ep.claims, ep.names, MAX_WORDS);
    const linkProblems = issues.filter((i) => i.rule === 'links');
    if (linkProblems.length)
      throw new ApiError(
        422,
        'unlinked_passage',
        'Every passage must link to approved facts of this chapter.',
        { issues: linkProblems },
      );
    const results = {
      issues,
      highCount: issues.filter((i) => i.severity === 'high').length,
      modelChecked: false,
      checkedAt: new Date().toISOString(),
    };
    await tx`update public.chapter_revisions set status = 'superseded' where episode_id = ${eid} and status in ('draft', 'in_review')`;
    const [r] = await tx<{ id: string; version: number }[]>`
      insert into public.chapter_revisions (project_id, episode_id, version, base_version, title, passages, check_results, status, editor_id)
      values (${access.projectId}, ${eid}, ${b.baseVersion + 1}, ${b.baseVersion}, ${b.title}, ${tx.json(b.passages)}, ${tx.json(results)}, 'draft', ${user.id})
      returning id, version`;
    if (latest)
      await tx`select public.invalidate_dependants(${access.projectId}, 'chapter_revision', ${latest.id}, 'chapter revised')`;
    await tx`select id from public.enqueue_job(${access.projectId}, 'chapter.check', ${`chapter.check:${r!.id}`}, ${tx.json({ revisionId: r!.id })})`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: 'chapter.revised',
      targetType: 'chapter_revision',
      targetId: r!.id,
      detail: { version: r!.version },
    });
    return { ...r!, check: results };
  });
  return c.json(out, 201);
});

/** Mark the latest revision in review (needs a finished check with no high-severity issue) or approved (no open sensitive objection). */
chapterRoutes.post('/v1/projects/:pid/chapters/:eid/revisions/:rid/status', editors, async (c) => {
  const eid = eidParam(c);
  const rid = c.req.param('rid');
  if (!UUID_RE.test(rid)) throw notFound();
  const b = await parseBody(c, revisionStatusSchema);
  const access = c.get('access');
  const out = await c.get('deps').sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`chapter:${eid}`}))`;
    const [r] = await tx<RevisionRow[]>`
      select id, version, title, passages, status, check_results from public.chapter_revisions where id = ${rid} and episode_id = ${eid} and project_id = ${access.projectId}`;
    if (!r) throw notFound();
    const [latest] = await tx<
      { version: number }[]
    >`select max(version) as version from public.chapter_revisions where episode_id = ${eid}`;
    if (r.version !== b.version || r.version !== latest!.version)
      throw new ApiError(
        409,
        'version_conflict',
        'A newer version of this chapter exists. Reload.',
      );
    if (b.to === 'in_review') {
      if (r.status !== 'draft')
        throw new ApiError(409, 'wrong_status', 'Only a draft can be sent for review.');
      if (!r.check_results?.modelChecked)
        throw new ApiError(
          422,
          'check_pending',
          'The check is still running. Try again in a moment.',
        );
      if (r.check_results.highCount > 0)
        throw new ApiError(422, 'check_blocks', 'Fix the high-severity check results first.');
    } else {
      if (r.status !== 'in_review')
        throw new ApiError(409, 'wrong_status', 'Send the chapter for review before approving it.');
      const [open] = await tx<{ n: number }[]>`
        select count(*)::int as n from public.reviews where target_type = 'chapter_revision' and target_id = ${r.id}
           and decision = 'objected' and sensitive and not stale and resolved_at is null`;
      if (open!.n > 0)
        throw new ApiError(
          422,
          'open_objection',
          'A sensitive objection is still open on this chapter.',
        );
    }
    await tx`update public.chapter_revisions set status = ${b.to} where id = ${r.id}`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: `chapter.${b.to}`,
      targetType: 'chapter_revision',
      targetId: r.id,
    });
    return { id: r.id, version: r.version, status: b.to };
  });
  return c.json(out);
});

/** Contributors approve or object to the latest revision in review (tied to that version; a later revision makes it stale). */
chapterRoutes.post('/v1/projects/:pid/reviews', async (c) => {
  const b = await parseBody(c, reviewSchema);
  const access = c.get('access');
  const user = c.get('user');
  const out = await c.get('deps').sql.begin(async (tx) => {
    const [r] = await tx<{ id: string; version: number; status: string }[]>`
      select id, version, status from public.chapter_revisions where id = ${b.targetId} and project_id = ${access.projectId}`;
    if (!r) throw notFound();
    if (r.version !== b.targetVersion)
      throw new ApiError(
        409,
        'version_conflict',
        'This chapter changed. Reload and review the new version.',
      );
    if (r.status !== 'in_review')
      throw new ApiError(422, 'not_in_review', 'This chapter is not open for review.');
    await tx`update public.reviews set stale = true where target_type = 'chapter_revision' and target_id = ${r.id} and reviewer_id = ${user.id} and not stale`;
    const [rev] = await tx<{ id: string }[]>`
      insert into public.reviews (project_id, reviewer_id, target_type, target_id, target_version, decision, reason, sensitive)
      values (${access.projectId}, ${user.id}, 'chapter_revision', ${r.id}, ${r.version}, ${b.decision}, ${b.reason || null}, ${b.decision === 'objected' && b.sensitive})
      returning id`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: user.id,
      action: `review.${b.decision}`,
      targetType: 'chapter_revision',
      targetId: r.id,
      detail: { sensitive: b.sensitive },
    });
    return { id: rev!.id };
  });
  return c.json(out, 201);
});

chapterRoutes.post('/v1/projects/:pid/reviews/:id/resolve', editors, async (c) => {
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) throw notFound();
  const { projectId } = c.get('access');
  const [r] = await c.get('deps').sql.begin(async (tx) => {
    const rows = await tx<
      { id: string }[]
    >`update public.reviews set resolved_at = now() where id = ${id} and project_id = ${projectId} and resolved_at is null returning id`;
    if (rows.length)
      await audit(tx, {
        projectId,
        actorId: c.get('user').id,
        action: 'review.resolved',
        targetType: 'review',
        targetId: id,
      });
    return rows;
  });
  if (!r) throw notFound();
  return c.json({ ok: true });
});

chapterRoutes.post('/v1/projects/:pid/comments', async (c) => {
  const b = await parseBody(c, commentSchema);
  const { projectId } = c.get('access');
  const out = await c.get('deps').sql.begin(async (tx) => {
    const [t] =
      await tx`select 1 from public.chapter_revisions where id = ${b.targetId} and project_id = ${projectId}`;
    if (!t) throw notFound();
    const [row] = await tx<{ id: string }[]>`
      insert into public.comments (project_id, target_type, target_id, author_id, body) values (${projectId}, ${b.targetType}, ${b.targetId}, ${c.get('user').id}, ${b.body}) returning id`;
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'comment.created',
      targetType: b.targetType,
      targetId: b.targetId,
    });
    return row!;
  });
  return c.json(out, 201);
});

/** What blocks an edition. Only sensitive objections until M9 adds consents, tracks and print checks. */
chapterRoutes.get('/v1/projects/:pid/blockers', async (c) => {
  const { projectId } = c.get('access');
  const rows = await c.get('deps').sql<
    { id: string; target_id: string; reason: string | null; title: string }[]
  >`
    select r.id, r.target_id, r.reason, cr.title from public.reviews r join public.chapter_revisions cr on cr.id = r.target_id
     where r.project_id = ${projectId} and r.target_type = 'chapter_revision' and r.decision = 'objected' and r.sensitive
       and not r.stale and r.resolved_at is null`;
  return c.json({
    blockers: rows.map((r) => ({
      kind: 'sensitive_objection',
      reviewId: r.id,
      revisionId: r.target_id,
      message: `Sensitive objection on "${r.title}": ${r.reason ?? ''}`,
    })),
  });
});
