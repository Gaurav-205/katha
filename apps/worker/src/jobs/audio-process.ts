import { createHash } from 'node:crypto';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { ffmpegVersion, makeTrack } from '../media/track';

/** Processes one version of a book track into a new derived asset. A newer version makes this run a no-op. */
export const audioProcess: JobHandler = async (job, ctx) => {
  const trackId = String(job.input.trackId ?? '');
  const version = Number(job.input.version ?? 0);
  const [t] = await ctx.sql<
    {
      id: string;
      project_id: string;
      version: number;
      source_asset_id: string;
      source_start_ms: number;
      source_end_ms: number;
      edits: { noiseReduction?: boolean };
    }[]
  >`
    select id, project_id, version, source_asset_id, source_start_ms, source_end_ms, edits from public.audio_tracks where id = ${trackId}`;
  if (!t) throw new PermanentJobError('track not found');
  if (t.version !== version) return { output: { skipped: 'a newer version exists' } };
  const [src] = await ctx.sql<
    { storage_key: string; contribution_id: string | null; status: string }[]
  >`
    select storage_key, contribution_id, status from public.assets where id = ${t.source_asset_id}`;
  if (!src || src.status !== 'ingested')
    throw new PermanentJobError('source recording is not available');
  const original = await ctx.store.get(src.storage_key);
  if (!original) throw new Error('source recording missing from storage');

  const { mp3, durationMs, lufs } = await makeTrack(original, {
    startMs: t.source_start_ms,
    endMs: t.source_end_ms,
    noiseReduction: !!t.edits?.noiseReduction,
  });
  const sha256 = createHash('sha256').update(mp3).digest('hex');
  const key = `projects/${t.project_id}/${t.source_asset_id}/track-${t.id}-v${t.version}.mp3`;
  await ctx.store.put(key, mp3, 'audio/mpeg');
  const ffmpeg = await ffmpegVersion();

  await ctx.sql.begin(async (tx) => {
    const [a] = await tx<{ id: string }[]>`
      insert into public.assets (project_id, contribution_id, derived_from, uploaded_by, kind, storage_key, mime_type, byte_size, sha256, duration_ms, status)
      values (${t.project_id}, ${src.contribution_id}, ${t.source_asset_id}, null, 'audio', ${key}, 'audio/mpeg', ${mp3.length}, ${sha256}, ${durationMs}, 'ingested')
      on conflict (storage_key) do update set sha256 = excluded.sha256, byte_size = excluded.byte_size
      returning id`;
    await tx`
      update public.audio_tracks set processed_asset_id = ${a!.id}, sha256 = ${sha256}, duration_ms = ${durationMs},
             loudness_lufs = ${lufs.toFixed(2)}, status = 'ready'
       where id = ${t.id} and version = ${version}`;
  });
  return { output: { sha256, durationMs, lufs, ffmpeg } };
};
