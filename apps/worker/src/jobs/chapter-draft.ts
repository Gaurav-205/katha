import { chapterDraftOutputSchema } from '@storybook/shared';
import { generateJson } from '../ai/generate-json';
import { loadPrompt } from '../ai/prompts';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { DEFAULT_WORD_BUDGET, DRAFT_PROMPT_ID, loadEpisode } from './chapter-shared';

/**
 * Drafts one chapter from its approved claims only. The server, not the model, enforces that every passage links
 * to this chapter's approved claims (checked inside validation, so a bad draft is retried once, then fails and the
 * reserved credit is refunded). Saves a new draft revision and queues chapter.check.
 */
export const chapterDraft: JobHandler = async (job, ctx) => {
  const episode = await loadEpisode(ctx.sql, String(job.input.episodeId ?? ''));
  if (!episode) throw new PermanentJobError('chapter is not part of the approved outline');
  if (!episode.claims.length) throw new PermanentJobError('this chapter has no approved facts');
  const ids = new Set(episode.claims.map((c) => c.id));
  const input = {
    episode: { title: episode.title, summary: episode.summary },
    claims: episode.claims,
    people: episode.people,
    voice: {
      viewpoint: 'third person, the group as "they"',
      formality: 'warm and plain',
      humour: 'only if a claim is funny',
      readingLevel: 'easy',
    },
    wordBudget: DEFAULT_WORD_BUDGET,
  };
  const schema = chapterDraftOutputSchema.superRefine((v, c) => {
    for (const p of v.passages) {
      if (!p.claimIds.length)
        c.addIssue({ code: 'custom', message: `passage ${p.id} links no claim` });
      for (const id of p.claimIds)
        if (!ids.has(id))
          c.addIssue({
            code: 'custom',
            message: `passage ${p.id} links ${id}, which is not a claim of this chapter`,
          });
    }
  });
  const { data, meta } = await generateJson(
    ctx.textModel,
    loadPrompt(DRAFT_PROMPT_ID),
    input,
    schema,
    6000,
  );
  if (ctx.signal.aborted) throw new Error('lease lost');

  const rev = await ctx.sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`chapter:${episode.episodeId}`}))`;
    const [r0] = await tx<
      { id: string }[]
    >`select id from public.chapter_revisions where created_by_job = ${job.id}`;
    if (r0) return r0; // already saved by an earlier attempt of this job
    const versions = await tx<{ next: number }[]>`
      select coalesce(max(version), 0) + 1 as next from public.chapter_revisions where episode_id = ${episode.episodeId}`;
    const next = versions[0]!.next;
    await tx`update public.chapter_revisions set status = 'superseded' where episode_id = ${episode.episodeId} and status in ('draft', 'in_review')`;
    const [r] = await tx<{ id: string }[]>`
      insert into public.chapter_revisions (project_id, episode_id, version, title, passages, status, created_by_job, prompt_version, model)
      values (${episode.projectId}, ${episode.episodeId}, ${next}, ${data.title}, ${tx.json(data.passages)}, 'draft', ${job.id}, ${DRAFT_PROMPT_ID}, ${`${meta.provider}/${meta.model}`})
      returning id`;
    for (const g of data.gaps)
      await tx`insert into public.questions (project_id, text) values (${episode.projectId}, ${`Chapter "${data.title}": ${g.question}`})`;
    return r!;
  });
  await ctx.queue.enqueue({
    projectId: episode.projectId,
    operation: 'chapter.check',
    idempotencyKey: `chapter.check:${rev.id}`,
    input: { revisionId: rev.id },
  });
  return {
    output: { revisionId: rev.id, passages: data.passages.length },
    provider: meta.provider,
    model: meta.model,
    costMicros: meta.costMicros,
  };
};
