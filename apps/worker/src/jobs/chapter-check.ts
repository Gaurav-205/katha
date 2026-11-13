import { chapterModelCheckSchema, checkChapter, type Passage } from '@storybook/shared';
import { generateJson } from '../ai/generate-json';
import { loadPrompt } from '../ai/prompts';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { CHECK_PROMPT_ID, DEFAULT_WORD_BUDGET, loadEpisode, peopleNames } from './chapter-shared';

/** Deterministic checks, then a separate model check. Results are stored on the revision; they flag, never certify. */
export const chapterCheck: JobHandler = async (job, ctx) => {
  const [rev] = await ctx.sql<{ id: string; episode_id: string; passages: Passage[] }[]>`
    select id, episode_id, passages from public.chapter_revisions where id = ${String(job.input.revisionId ?? '')}`;
  if (!rev) throw new PermanentJobError('revision not found');
  const episode = await loadEpisode(ctx.sql, rev.episode_id);
  if (!episode) throw new PermanentJobError('chapter is not part of the approved outline');
  const claims = new Map(episode.claims.map((c) => [c.id, c]));
  const deterministic = checkChapter(
    rev.passages,
    claims,
    peopleNames(episode),
    DEFAULT_WORD_BUDGET,
  );
  const input = {
    passages: rev.passages.map((p) => ({
      id: p.id,
      text: p.text,
      linkedClaims: p.claimIds.map((id) => claims.get(id)).filter(Boolean),
    })),
  };
  const { data, meta } = await generateJson(
    ctx.textModel,
    loadPrompt(CHECK_PROMPT_ID),
    input,
    chapterModelCheckSchema,
    3000,
  );
  const issues = [...deterministic, ...data.issues.map((i) => ({ ...i, rule: 'model' as const }))];
  const results = {
    issues,
    highCount: issues.filter((i) => i.severity === 'high').length,
    modelChecked: true,
    checkedAt: new Date().toISOString(),
    prompt: CHECK_PROMPT_ID,
    model: `${meta.provider}/${meta.model}`,
  };
  await ctx.sql`update public.chapter_revisions set check_results = ${ctx.sql.json(results)} where id = ${rev.id}`;
  return {
    output: { highCount: results.highCount, issues: issues.length },
    provider: meta.provider,
    model: meta.model,
    costMicros: meta.costMicros,
  };
};
