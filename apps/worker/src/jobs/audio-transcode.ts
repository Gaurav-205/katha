import { createHash } from 'node:crypto';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { toSpeechFlac } from '../media/ffmpeg';
import { probeAudio } from '../media/probe';

/** Makes the speech copy (a new derived asset; the original is untouched), then queues transcription. */
export const audioTranscode: JobHandler = async (job, ctx) => {
  const assetId = String(job.input.assetId ?? '');
  const [a] = await ctx.sql<
    {
      id: string;
      project_id: string;
      contribution_id: string | null;
      storage_key: string;
      status: string;
    }[]
  >`
    select id, project_id, contribution_id, storage_key, status from public.assets
     where id = ${assetId} and kind = 'audio' and derived_from is null`;
  if (!a) throw new PermanentJobError('recording not found');
  if (a.status !== 'ingested') return { output: { skipped: a.status } };

  const key = `projects/${a.project_id}/${a.id}/speech.flac`;
  const [existing] = await ctx.sql`select 1 from public.assets where storage_key = ${key}`;
  if (!existing) {
    const original = await ctx.store.get(a.storage_key);
    if (!original) throw new Error('original missing from storage');
    const flac = await toSpeechFlac(original);
    await ctx.store.put(key, flac, 'audio/flac');
    const probe = await probeAudio(flac);
    await ctx.sql`
      insert into public.assets (project_id, contribution_id, derived_from, uploaded_by, kind, storage_key, mime_type,
                                 byte_size, sha256, duration_ms, status)
      values (${a.project_id}, ${a.contribution_id}, ${a.id}, null, 'audio', ${key}, 'audio/flac',
              ${flac.length}, ${createHash('sha256').update(flac).digest('hex')}, ${probe.durationMs}, 'ingested')
      on conflict (storage_key) do nothing`;
  }
  await ctx.queue.enqueue({
    projectId: a.project_id,
    operation: 'transcribe',
    idempotencyKey: `transcribe:${a.id}:${ctx.transcriber.id}`,
    input: { assetId: a.id },
  });
  return { output: { key } };
};
