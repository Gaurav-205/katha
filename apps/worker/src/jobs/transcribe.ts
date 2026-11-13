import { markUncertain } from '@storybook/shared';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';

const MAX_HINTS = 50;

/** Names of people in the project and places people wrote down, to help the transcriber spell them. */
async function projectHints(
  ctx: Parameters<JobHandler>[1],
  projectId: string,
  contributionId: string | null,
) {
  const rows = await ctx.sql<{ hint: string }[]>`
    select distinct h as hint from (
      select display_name as h from public.people where project_id = ${projectId}
      union all select unnest(aliases) from public.people where project_id = ${projectId}
      union all select c.context->>'where' from public.contributions c
        where c.project_id = ${projectId} and (c.visibility = 'submitted' or c.id = ${contributionId})
    ) x where h is not null and h <> '' and h <> 'dont_remember' and length(h) <= 80
    order by 1 limit ${MAX_HINTS}`;
  return rows.map((r) => r.hint);
}

/**
 * Transcribes the speech copy of a recording. Exactly one transcript per recording and provider/model:
 * the insert is guarded by a unique index, so a re-run after a worker restart changes nothing.
 */
export const transcribe: JobHandler = async (job, ctx) => {
  const assetId = String(job.input.assetId ?? '');
  const [a] = await ctx.sql<
    {
      id: string;
      project_id: string;
      contribution_id: string | null;
      status: string;
      language: string;
    }[]
  >`
    select a.id, a.project_id, a.contribution_id, a.status, p.input_language as language
      from public.assets a join public.projects p on p.id = a.project_id
     where a.id = ${assetId} and a.kind = 'audio' and a.derived_from is null`;
  if (!a) throw new PermanentJobError('recording not found');
  if (a.status !== 'ingested') return { output: { skipped: a.status } };
  const [provider, model] = ctx.transcriber.id.split('/') as [string, string];
  const [done] = await ctx.sql<{ id: string }[]>`
    select id from public.transcripts where asset_id = ${a.id} and provider = ${provider} and model = ${model}`;
  if (done) return { output: { transcriptId: done.id, skipped: 'exists' } };

  const [speech] = await ctx.sql<{ storage_key: string; duration_ms: number | null }[]>`
    select storage_key, duration_ms from public.assets
     where derived_from = ${a.id} and kind = 'audio' and mime_type = 'audio/flac' and status = 'ingested'`;
  if (!speech) throw new Error('speech copy not ready'); // retry later
  const audio = await ctx.store.get(speech.storage_key);
  if (!audio) throw new Error('speech copy missing from storage');

  const hints = await projectHints(ctx, a.project_id, a.contribution_id);
  const result = await ctx.transcriber.transcribe({
    audio,
    mimeType: 'audio/flac',
    language: a.language,
    hints,
    durationMs: speech.duration_ms,
  });
  if (ctx.signal.aborted) throw new Error('lease lost');

  const transcriptId = await ctx.sql.begin(async (tx) => {
    const [t] = await tx<{ id: string }[]>`
      insert into public.transcripts (project_id, asset_id, contribution_id, language, provider, model)
      values (${a.project_id}, ${a.id}, ${a.contribution_id}, ${result.language}, ${result.provider}, ${result.model})
      on conflict (asset_id, provider, model) do nothing
      returning id`;
    if (!t) return null; // another run finished first
    for (const [idx, s] of result.segments.entries()) {
      await tx`
        insert into public.transcript_segments (transcript_id, idx, start_ms, end_ms, speaker_label, original_text, text)
        values (${t.id}, ${idx}, ${s.startMs}, ${s.endMs}, ${s.speaker ?? null}, ${s.text}, ${markUncertain(s.text, s.uncertainWords)})`;
    }
    return t.id;
  });
  return {
    output: { transcriptId, segments: result.segments.length, hintCount: hints.length },
    provider: result.provider,
    model: result.model,
    costMicros: result.costMicros,
  };
};
