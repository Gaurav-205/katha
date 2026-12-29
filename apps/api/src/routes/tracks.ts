import { Hono } from 'hono';
import type { TransactionSql } from 'postgres';
import { trackCreateSchema, trackDecisionSchema, trackTrimSchema } from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, staleVersion, UUID_RE } from '../lib/errors';
import { limitHeavyJobs } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject, requireActor } from '../middleware/project';
import type { Env } from '../deps';

export const trackRoutes = new Hono<Env>();
trackRoutes.use('/v1/projects/:pid/audio-tracks', requireUser, requireAdult, loadProject);
trackRoutes.use('/v1/projects/:pid/audio-tracks/*', requireUser, requireAdult, loadProject);
const editors = requireActor('editor', 'staff');

const enqueueProcess = (tx: TransactionSql, projectId: string, trackId: string, version: number) =>
  tx`select id from public.enqueue_job(${projectId}, 'audio.process', ${`audio.process:${trackId}:v${version}`}, ${tx.json({ trackId, version })})`;

/** A recording that may go in the book: an accepted original from a submitted memory that is not kept out. */
async function usableRecording(tx: TransactionSql, projectId: string, assetId: string) {
  const [a] = await tx<{ id: string; duration_ms: number | null; uploaded_by: string }[]>`
    select a.id, a.duration_ms, a.uploaded_by from public.assets a join public.contributions c on c.id = a.contribution_id
     where a.id = ${assetId} and a.project_id = ${projectId} and a.kind = 'audio' and a.derived_from is null and a.status = 'ingested'
       and c.visibility = 'submitted' and not c.exclude_from_book`;
  return a ?? null;
}

const withinRecording = (durationMs: number | null, endMs: number) => {
  if (durationMs !== null && endMs > durationMs + 50)
    throw new ApiError(422, 'beyond_recording', 'The clip ends after the recording does.');
};

/** Select a clip from a recording for a chapter. Processing runs in the worker. */
trackRoutes.post('/v1/projects/:pid/audio-tracks', editors, limitHeavyJobs, async (c) => {
  const b = await parseBody(c, trackCreateSchema);
  const { projectId } = c.get('access');
  const out = await c.get('deps').sql.begin(async (tx) => {
    const [ep] =
      await tx`select 1 from public.episodes e join public.outlines o on o.id = e.outline_id
                           where e.id = ${b.episodeId} and e.project_id = ${projectId} and o.status = 'approved'`;
    if (!ep)
      throw new ApiError(422, 'unknown_chapter', 'Choose a chapter of the approved outline.');
    const rec = await usableRecording(tx, projectId, b.sourceAssetId);
    if (!rec)
      throw new ApiError(
        422,
        'unusable_recording',
        'That recording is not available for the book.',
      );
    withinRecording(rec.duration_ms, b.endMs);
    const [speaker] = await tx<
      { id: string }[]
    >`select id from public.people where project_id = ${projectId} and linked_user_id = ${rec.uploaded_by} limit 1`;
    const [t] = await tx<{ id: string; version: number }[]>`
      insert into public.audio_tracks (project_id, episode_id, treatment, source_asset_id, source_start_ms, source_end_ms, speaker_person_id, edits, status)
      values (${projectId}, ${b.episodeId}, ${b.treatment}, ${rec.id}, ${b.startMs}, ${b.endMs}, ${speaker?.id ?? null}, ${tx.json({ noiseReduction: b.noiseReduction })}, 'processing')
      returning id, version`;
    await enqueueProcess(tx, projectId, t!.id, t!.version);
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'track.created',
      targetType: 'audio_track',
      targetId: t!.id,
    });
    return t!;
  });
  return c.json(out, 201);
});

/** Change the trim (or cleanup). New version: the old processed file stays, the speaker must approve again. */
trackRoutes.patch('/v1/projects/:pid/audio-tracks/:tid', editors, async (c) => {
  const tid = c.req.param('tid');
  if (!UUID_RE.test(tid)) throw notFound();
  const b = await parseBody(c, trackTrimSchema);
  const { projectId } = c.get('access');
  const out = await c.get('deps').sql.begin(async (tx) => {
    const [t] = await tx<
      { id: string; version: number; source_asset_id: string; edits: Record<string, unknown> }[]
    >`
      select id, version, source_asset_id, edits from public.audio_tracks where id = ${tid} and project_id = ${projectId} for update`;
    if (!t) throw notFound();
    if (t.version !== b.version) return { stale: t.version };
    const rec = await usableRecording(tx, projectId, t.source_asset_id);
    if (!rec)
      throw new ApiError(
        422,
        'unusable_recording',
        'That recording is no longer available for the book.',
      );
    withinRecording(rec.duration_ms, b.endMs);
    const edits = {
      ...t.edits,
      ...(b.noiseReduction === undefined ? {} : { noiseReduction: b.noiseReduction }),
    };
    const [u] = await tx<{ id: string; version: number }[]>`
      update public.audio_tracks set source_start_ms = ${b.startMs}, source_end_ms = ${b.endMs}, edits = ${tx.json(edits)},
             processed_asset_id = null, sha256 = null, duration_ms = null, loudness_lufs = null, status = 'processing', version = version + 1
       where id = ${t.id} returning id, version`;
    await tx`select public.invalidate_dependants(${projectId}, 'audio_track', ${t.id}, 'track trim changed')`;
    await enqueueProcess(tx, projectId, u!.id, u!.version);
    await audit(tx, {
      projectId,
      actorId: c.get('user').id,
      action: 'track.trimmed',
      targetType: 'audio_track',
      targetId: t.id,
      detail: { startMs: b.startMs, endMs: b.endMs },
    });
    return u!;
  });
  if ('stale' in out) throw staleVersion({ version: out.stale });
  return c.json(out);
});

/** The speaker approves or rejects their own voice, for exactly the processed file they heard (checksum). */
trackRoutes.post('/v1/projects/:pid/audio-tracks/:tid/:decision{approve|reject}', async (c) => {
  const tid = c.req.param('tid');
  if (!UUID_RE.test(tid)) throw notFound();
  const b = await parseBody(c, trackDecisionSchema);
  const approve = c.req.param('decision') === 'approve';
  const { projectId } = c.get('access');
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const [t] = await tx<
      {
        id: string;
        version: number;
        status: string;
        sha256: string | null;
        speaker: string;
        person: string | null;
      }[]
    >`
      select t.id, t.version, t.status, t.sha256, a.uploaded_by as speaker, t.speaker_person_id as person
        from public.audio_tracks t join public.assets a on a.id = t.source_asset_id
       where t.id = ${tid} and t.project_id = ${projectId} for update of t`;
    if (!t) throw notFound();
    if (t.speaker !== user.id) throw forbidden('Only the person speaking can approve their voice.');
    if (t.version !== b.version || t.sha256 !== b.sha256)
      throw new ApiError(
        409,
        'version_conflict',
        'This clip changed since you listened. Listen again, then decide.',
      );
    if (!['ready', 'approved', 'rejected'].includes(t.status))
      throw new ApiError(422, 'not_ready', 'The clip is still being prepared.');
    await tx`update public.consents set stale = true where target_type = 'audio_track' and target_id = ${t.id} and user_id = ${user.id} and not stale`;
    await tx`
      insert into public.consents (project_id, user_id, person_id, purpose, target_type, target_id, target_version, target_sha256, decision)
      values (${projectId}, ${user.id}, ${t.person}, 'publish_voice', 'audio_track', ${t.id}, ${t.version}, ${t.sha256}, ${approve ? 'granted' : 'refused'})`;
    await tx`update public.audio_tracks set status = ${approve ? 'approved' : 'rejected'} where id = ${t.id}`;
    await audit(tx, {
      projectId,
      actorId: user.id,
      action: approve ? 'track.voice_approved' : 'track.voice_rejected',
      targetType: 'audio_track',
      targetId: t.id,
      detail: { reason: b.reason || undefined },
    });
  });
  return c.json({ ok: true });
});
