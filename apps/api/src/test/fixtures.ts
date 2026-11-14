import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newBook, tokenFrom, type createHarness, type TestUser } from './harness';

type Harness = ReturnType<typeof createHarness>;
export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tmp = mkdtempSync(join(tmpdir(), 'sb-fx-'));
const make = (args: string[], name: string) => {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, join(tmp, name)]);
  return new Uint8Array(readFileSync(join(tmp, name)));
};
export const mp3 = make(
  ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', '-b:a', '64k'],
  't.mp3',
);
const webm = make(
  ['-f', 'lavfi', '-i', 'sine=frequency=300:duration=4', '-c:a', 'libopus'],
  'v.webm',
);
const jpg = make(['-f', 'lavfi', '-i', 'color=c=olive:s=1600x1200', '-frames:v', '1'], 'p.jpg');

export interface Cast {
  organiser: TestUser;
  asha: TestUser;
  editor: TestUser;
}

/** A complete book: 2 approved chapters (claims sourced from text and a transcript segment), a photo, 2 approved tracks. */
export async function readyBook(h: Harness, { organiser, asha, editor }: Cast) {
  const pid = (await organiser.call('POST', '/v1/projects', newBook('Edition book'))).body!
    .id as string;
  const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
    email: asha.email,
  });
  await asha.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  await h.sql`insert into public.project_members (project_id, user_id, role) values (${pid}, ${editor.id}, 'editor')`;
  await h.sql`update public.projects set status = 'CHAPTER_REVIEW' where id = ${pid}`;
  const cid = randomUUID();
  await h.sql`insert into public.contributions (id, project_id, author_id, body_text, visibility, submitted_at) values (${cid}, ${pid}, ${asha.id}, 'Meera borrowed a kettle.', 'submitted', now())`;
  const put = async (
    bytes: Uint8Array,
    kind: string,
    mime: string,
    extra: { derived?: string; w?: number; ht?: number; dur?: number } = {},
  ) => {
    const key = `projects/${pid}/${randomUUID()}/f`;
    await h.store.put(key, bytes, mime);
    const [a] = await h.sql<{ id: string }[]>`
      insert into public.assets (project_id, contribution_id, derived_from, uploaded_by, kind, storage_key, mime_type, byte_size, sha256, width, height, duration_ms, status)
      values (${pid}, ${cid}, ${extra.derived ?? null}, ${extra.derived ? null : asha.id}, ${kind}, ${key}, ${mime}, ${bytes.length}, ${sha(bytes)}, ${extra.w ?? null}, ${extra.ht ?? null}, ${extra.dur ?? null}, 'ingested') returning id`;
    return a!.id;
  };
  const rec = await put(webm, 'audio', 'audio/webm', { dur: 4000 });
  const photo = await put(jpg, 'photo', 'image/jpeg', { w: 1600, ht: 1200 });
  const [t] = await h.sql<
    { id: string }[]
  >`insert into public.transcripts (project_id, asset_id, contribution_id, language, provider, model) values (${pid}, ${rec}, ${cid}, 'en', 'mock', 'm') returning id`;
  const [seg] = await h.sql<
    { id: string }[]
  >`insert into public.transcript_segments (transcript_id, idx, start_ms, end_ms, original_text, text) values (${t!.id}, 0, 0, 4000, 'We cooked maggi.', 'We cooked maggi.') returning id`;
  const claim = async (
    statement: string,
    src: { contribution_id?: string; transcript_segment_id?: string },
  ) => {
    const [c] = await h.sql<
      { id: string }[]
    >`insert into public.claims (project_id, statement, type, status, origin_contribution_id) values (${pid}, ${statement}, 'event', 'approved', ${cid}) returning id`;
    await h.sql`insert into public.claim_sources (claim_id, contribution_id, transcript_segment_id, excerpt) values (${c!.id}, ${src.contribution_id ?? null}, ${src.transcript_segment_id ?? null}, 'x')`;
    return c!.id;
  };
  const c1 = await claim('Meera borrowed a kettle.', { contribution_id: cid });
  const c2 = await claim('They cooked maggi.', { transcript_segment_id: seg!.id });
  const [o] = await h.sql<
    { id: string }[]
  >`insert into public.outlines (project_id, version, status) values (${pid}, 1, 'approved') returning id`;
  const eps: string[] = [];
  const tracks: string[] = [];
  for (const [pos, title, claimId] of [
    [1, 'The kettle', c1],
    [2, 'Maggi', c2],
  ] as const) {
    const [e] = await h.sql<
      { id: string }[]
    >`insert into public.episodes (outline_id, project_id, position, title) values (${o!.id}, ${pid}, ${pos}, ${title}) returning id`;
    await h.sql`insert into public.episode_items (episode_id, item_type, item_id) values (${e!.id}, 'claim', ${claimId})`;
    if (pos === 1)
      await h.sql`insert into public.episode_items (episode_id, item_type, item_id) values (${e!.id}, 'photo', ${photo})`;
    await h.sql`insert into public.chapter_revisions (project_id, episode_id, version, title, passages, status)
      values (${pid}, ${e!.id}, 1, ${title}, ${h.sql.json([{ id: 'p1', text: pos === 1 ? 'Meera borrowed a kettle.' : 'They cooked maggi.', claimIds: [claimId], kind: 'narration' }])}, 'approved')`;
    const processed = await put(mp3, 'audio', 'audio/mpeg', { derived: rec, dur: 2000 });
    const [tr] = await h.sql<{ id: string }[]>`
      insert into public.audio_tracks (project_id, episode_id, source_asset_id, source_start_ms, source_end_ms, processed_asset_id, sha256, duration_ms, status)
      values (${pid}, ${e!.id}, ${rec}, 0, 2000, ${processed}, ${sha(mp3)}, 2000, 'approved') returning id`;
    await h.sql`insert into public.consents (project_id, user_id, purpose, target_type, target_id, target_version, target_sha256, decision)
      values (${pid}, ${asha.id}, 'publish_voice', 'audio_track', ${tr!.id}, 1, ${sha(mp3)}, 'granted')`;
    eps.push(e!.id);
    tracks.push(tr!.id);
  }
  return { pid, cid, seg: seg!.id, c1, eps, tracks, photo, transcript: t!.id };
}
