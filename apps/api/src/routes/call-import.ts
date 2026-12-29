import { Hono } from 'hono';
import { callImportSchema, parseCallTranscript, toDrafts } from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, staleVersion } from '../lib/errors';
import { mailMembers, trySend, wordsReadyMail } from '../lib/mail';
import { parseBody } from '../lib/validate';
import { requireActor } from '../middleware/project';
import type { Env } from '../deps';
import { loadOpenCall } from './calls';

/** The access checks for this path are in calls.ts, which is mounted first. */
export const callImportRoutes = new Hono<Env>();

/**
 * Staff paste the call transcript once. Each member gets their own words as private drafts that only they can see,
 * change and submit. The transcript is not stored, logged or returned (docs/security.md).
 */
callImportRoutes.post(
  '/v1/projects/:pid/calls/:callId/import',
  requireActor('staff'),
  async (c) => {
    const b = await parseBody(c, callImportSchema);
    const call = await loadOpenCall(c);
    const { projectId, status } = c.get('access');
    if (status !== 'COLLECTING' && status !== 'FACT_REVIEW')
      throw new ApiError(422, 'collection_closed', 'This book is no longer taking new memories.');

    const { turns, speakers, unnamed } = parseCallTranscript(b.transcript);
    if (!turns.length)
      throw new ApiError(422, 'no_speakers', 'We could not find any “Name: words” lines.');
    const who = new Map(b.speakers.map((s) => [s.name, s.userId]));
    const unanswered = speakers.filter((s) => !who.has(s.name)).map((s) => s.name);
    if (unanswered.length)
      throw new ApiError(422, 'speaker_unmatched', 'Say who each speaker is, or skip them.', {
        speakers: unanswered,
      });

    const byUser = new Map<string, string[]>();
    for (const t of turns) {
      const userId = who.get(t.speaker);
      if (userId) byUser.set(userId, [...(byUser.get(userId) ?? []), t.text]);
    }
    if (!byUser.size)
      throw new ApiError(422, 'everyone_skipped', 'Match at least one speaker to a member.');

    const actorId = c.get('user').id;
    const done = await c.get('deps').sql.begin(async (tx) => {
      const [row] = await tx`
      update public.call_sessions
         set status = 'done', recording_consent_at = now(), recording_consent_by = ${actorId}, version = version + 1
       where id = ${call.id} and version = ${b.version} and status in ('requested', 'scheduled')
      returning id`;
      if (!row) return null;
      const members = await tx<{ user_id: string }[]>`
      select user_id from public.project_members
       where project_id = ${projectId} and user_id in ${tx([...byUser.keys()])} and revoked_at is null
         for share`;
      if (members.length !== byUser.size)
        throw new ApiError(422, 'not_a_member', 'Everyone you match must have joined this book.');
      const imported = [];
      for (const [userId, texts] of byUser) {
        const drafts = toDrafts(texts);
        for (const [i, text] of drafts.entries()) {
          const title =
            drafts.length > 1 ? `Our call, part ${i + 1} of ${drafts.length}` : 'Our call';
          await tx`
          insert into public.contributions (project_id, author_id, title, body_text, source_call_id, source_part)
          values (${projectId}, ${userId}, ${title}, ${text}, ${call.id}, ${i + 1})`;
        }
        imported.push({ userId, drafts: drafts.length });
      }
      // Numbers only: what people said stays between them and their drafts.
      await audit(tx, {
        projectId,
        actorId,
        action: 'call.imported',
        targetType: 'call_session',
        targetId: call.id,
        detail: {
          consentConfirmed: true,
          members: imported.length,
          drafts: imported.reduce((n, i) => n + i.drafts, 0),
          skippedSpeakers: speakers.length - speakers.filter((s) => who.get(s.name)).length,
          unnamedLines: unnamed.length,
        },
      });
      return imported;
    });
    if (!done) throw staleVersion({ version: call.version });
    const deps = c.get('deps');
    const emailed = await trySend(
      deps,
      `words-ready/${call.id}`,
      mailMembers(
        deps,
        projectId,
        (to) => wordsReadyMail(deps, to, projectId, call.title),
        (id) => byUser.has(id),
      ),
    );
    return c.json({ imported: done, emailed }, 201);
  },
);
