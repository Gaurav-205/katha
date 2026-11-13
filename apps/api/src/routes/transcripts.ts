import { Hono } from 'hono';
import { segmentCorrectionSchema } from '@storybook/shared';
import { actAs } from '../lib/as-user';
import { audit } from '../lib/audit';
import { ApiError, notFound, staleVersion, UUID_RE } from '../lib/errors';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject } from '../middleware/project';
import type { Env } from '../deps';

export const transcriptRoutes = new Hono<Env>();
transcriptRoutes.use('/v1/projects/:pid/transcripts/*', requireUser, requireAdult, loadProject);

interface TranscriptAccess {
  id: string;
  contribution_id: string | null;
  visibility: string | null;
  speaker_id: string | null;
  visible: boolean;
}

/** Loads a transcript the caller can see; `isSpeaker` = author of the recording's memory. */
async function loadTranscript(
  c: import('hono').Context<Env>,
  tx: import('postgres').TransactionSql,
) {
  const tid = c.req.param('tid') ?? '';
  if (!UUID_RE.test(tid)) throw notFound();
  await actAs(tx, c.get('user').id);
  const [t] = await tx<TranscriptAccess[]>`
    select t.id, t.contribution_id, c.visibility, c.author_id as speaker_id,
           (t.contribution_id is null or public.can_see_contribution(t.contribution_id)) as visible
      from public.transcripts t left join public.contributions c on c.id = t.contribution_id
     where t.id = ${tid} and t.project_id = ${c.get('access').projectId}`;
  if (!t || !t.visible) throw notFound();
  const isSpeaker = t.speaker_id === c.get('user').id;
  const isEditor = c.get('access').actors.some((a) => a === 'editor' || a === 'staff');
  return { t, isSpeaker, isEditor };
}

/** Correct one segment. Updates `text` only; `original_text` keeps the provider's words. Stale version -> 409. */
transcriptRoutes.patch('/v1/projects/:pid/transcripts/:tid/segments/:sid', async (c) => {
  const { text, version } = await parseBody(c, segmentCorrectionSchema);
  const sid = c.req.param('sid');
  if (!UUID_RE.test(sid)) throw notFound();
  const { sql } = c.get('deps');
  const user = c.get('user');
  const { projectId } = c.get('access');
  const result = await sql.begin(async (tx) => {
    const { t, isSpeaker, isEditor } = await loadTranscript(c, tx);
    if (!isSpeaker && !isEditor)
      throw new ApiError(
        403,
        'forbidden',
        'Only the speaker or an editor can correct this transcript.',
      );
    const [seg] = await tx<{ id: string; text: string; version: number }[]>`
      select id, text, version from public.transcript_segments where id = ${sid} and transcript_id = ${t.id} for update`;
    if (!seg) throw notFound();
    if (seg.version !== version) return { stale: seg.version, text: seg.text };
    if (seg.text === text) return { id: seg.id, version: seg.version, text };
    const [u] = await tx<{ id: string; version: number; text: string }[]>`
      update public.transcript_segments
         set text = ${text}, corrected_by = ${user.id}, corrected_at = now(), version = version + 1
       where id = ${seg.id} returning id, version, text`;
    await tx`
      insert into public.transcript_segment_edits (segment_id, version, previous_text, text, edited_by)
      values (${seg.id}, ${u!.version}, ${seg.text}, ${text}, ${user.id})`;
    await audit(tx, {
      projectId,
      actorId: user.id,
      action: 'transcript.segment_corrected',
      targetType: 'transcript_segment',
      targetId: seg.id,
    });
    // A correction changes a source (rule 8). Confirmation must be given again after any later change.
    await tx`update public.transcripts set speaker_confirmed_at = null where id = ${t.id}`;
    await tx`select public.invalidate_dependants(${projectId}, 'transcript_segment', ${seg.id}, 'transcript corrected')`;
    return u!;
  });
  if ('stale' in result) throw staleVersion({ version: result.stale, text: result.text });
  return c.json(result);
});

/** The speaker confirms their transcript reads right. */
transcriptRoutes.post('/v1/projects/:pid/transcripts/:tid/confirm', async (c) => {
  const { sql } = c.get('deps');
  const user = c.get('user');
  const { projectId } = c.get('access');
  await sql.begin(async (tx) => {
    const { t, isSpeaker } = await loadTranscript(c, tx);
    if (!isSpeaker)
      throw new ApiError(403, 'forbidden', 'Only the speaker can confirm their transcript.');
    await tx`update public.transcripts set speaker_confirmed_at = now() where id = ${t.id}`;
    await audit(tx, {
      projectId,
      actorId: user.id,
      action: 'transcript.confirmed',
      targetType: 'transcript',
      targetId: t.id,
    });
  });
  return c.json({ ok: true });
});
