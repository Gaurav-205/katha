import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockTextModel, MockTranscriber } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { createHarness, newBook, tokenFrom, type TestUser } from './test/harness';

const h = createHarness();
afterAll(() => h.close());
const queue = createQueue(h.workerSql);
async function drain() {
  for (let i = 0; i < 20; i++) {
    if (
      !(await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql: h.workerSql,
        store: h.store,
        handlers,
        workerId: 'w-m7',
        leaseSeconds: 60,
        log: () => {},
      }))
    )
      return;
  }
}
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tmp = mkdtempSync(join(tmpdir(), 'sb-m7-'));
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=220:duration=9',
  '-af',
  'volume=0.05',
  '-c:a',
  'libopus',
  join(tmp, 'v.webm'),
]);
const voice = new Uint8Array(readFileSync(join(tmp, 'v.webm')));

let organiser: TestUser, asha: TestUser, ravi: TestUser, editor: TestUser;
beforeAll(async () => {
  [organiser, asha, ravi, editor] = await Promise.all([h.user(), h.user(), h.user(), h.user()]);
});

async function book() {
  const pid = (await organiser.call('POST', '/v1/projects', newBook('Audio book'))).body!
    .id as string;
  for (const u of [asha, ravi]) {
    const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: u.email });
    await u.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  }
  await h.sql`insert into public.project_members (project_id, user_id, role) values (${pid}, ${editor.id}, 'editor')`;
  await h.sql`update public.projects set status = 'CHAPTER_REVIEW' where id = ${pid}`;
  const [o] = await h.sql<
    { id: string }[]
  >`insert into public.outlines (project_id, version, status) values (${pid}, 1, 'approved') returning id`;
  const [e] = await h.sql<
    { id: string }[]
  >`insert into public.episodes (outline_id, project_id, position, title) values (${o!.id}, ${pid}, 1, 'The kettle') returning id`;
  await h.sql`insert into public.people (project_id, display_name, linked_user_id) values (${pid}, 'Asha', ${asha.id})`;
  const recording = async (opts: { submitted?: boolean; excluded?: boolean } = {}) => {
    const cid = randomUUID();
    await h.sql`insert into public.contributions (id, project_id, author_id, visibility, exclude_from_book, submitted_at)
      values (${cid}, ${pid}, ${asha.id}, ${opts.submitted === false ? 'private_draft' : 'submitted'}, ${!!opts.excluded}, now())`;
    const key = `projects/${pid}/${randomUUID()}/original.webm`;
    await h.store.put(key, voice, 'audio/webm');
    const [a] = await h.sql<{ id: string }[]>`
      insert into public.assets (project_id, contribution_id, uploaded_by, kind, storage_key, mime_type, byte_size, sha256, duration_ms, status)
      values (${pid}, ${cid}, ${asha.id}, 'audio', ${key}, 'audio/webm', ${voice.length}, ${sha(voice)}, 9000, 'ingested') returning id`;
    return { assetId: a!.id, key };
  };
  return { pid, eid: e!.id, recording };
}

const track = async (id: string) =>
  (await h.sql`select * from public.audio_tracks where id = ${id}`)[0]!;

describe('audio tracks', () => {
  it('processes a clip into a separate, loudness-normalised MP3; the original is untouched', async () => {
    const { pid, eid, recording } = await book();
    const rec = await recording();
    const r = await editor.call('POST', `/v1/projects/${pid}/audio-tracks`, {
      episodeId: eid,
      sourceAssetId: rec.assetId,
      startMs: 1000,
      endMs: 6000,
      noiseReduction: true,
    });
    expect(r.status).toBe(201);
    await drain();
    const t = await track(r.body!.id);
    expect(t).toMatchObject({ status: 'ready', version: 1 });
    expect(Math.abs(Number(t.loudness_lufs) - -16)).toBeLessThan(1);
    expect(Math.abs(t.duration_ms - 5000)).toBeLessThan(150);
    const [processed] =
      await h.sql`select mime_type, derived_from, sha256 from public.assets where id = ${t.processed_asset_id}`;
    expect(processed).toEqual({
      mime_type: 'audio/mpeg',
      derived_from: rec.assetId,
      sha256: t.sha256,
    });
    expect(sha((await h.store.get(rec.key))!)).toBe(sha(voice));
    const [orig] = await h.sql`select sha256, status from public.assets where id = ${rec.assetId}`;
    expect(orig).toEqual({ sha256: sha(voice), status: 'ingested' });
    const [job] =
      await h.sql`select output from public.jobs where operation = 'audio.process' and input->>'trackId' = ${t.id}`;
    expect(job!.output.ffmpeg).toMatch(/^ffmpeg version /);
  });

  it('same inputs give the same checksum; changing the trim invalidates the speaker approval', async () => {
    const { pid, eid, recording } = await book();
    const rec = await recording();
    const id = (
      await editor.call('POST', `/v1/projects/${pid}/audio-tracks`, {
        episodeId: eid,
        sourceAssetId: rec.assetId,
        startMs: 2000,
        endMs: 5000,
      })
    ).body!.id;
    await drain();
    const v1 = await track(id);

    expect(
      (
        await ravi.call('POST', `/v1/projects/${pid}/audio-tracks/${id}/approve`, {
          version: 1,
          sha256: v1.sha256,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/audio-tracks/${id}/approve`, {
          version: 1,
          sha256: 'f'.repeat(64),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/audio-tracks/${id}/approve`, {
          version: 1,
          sha256: v1.sha256,
        })
      ).status,
    ).toBe(200);
    expect((await track(id)).status).toBe('approved');
    const [consent] =
      await h.sql`select purpose, decision, target_version, target_sha256, stale from public.consents where target_id = ${id}`;
    expect(consent).toEqual({
      purpose: 'publish_voice',
      decision: 'granted',
      target_version: 1,
      target_sha256: v1.sha256,
      stale: false,
    });

    // same trim again → identical bytes
    await editor.call('PATCH', `/v1/projects/${pid}/audio-tracks/${id}`, {
      startMs: 2000,
      endMs: 5000,
      version: 1,
    });
    await drain();
    const v2 = await track(id);
    expect(v2).toMatchObject({ version: 2, status: 'ready', sha256: v1.sha256 });
    expect((await h.sql`select stale from public.consents where target_id = ${id}`)[0]!.stale).toBe(
      true,
    );
    expect(
      (
        await asha.call('POST', `/v1/projects/${pid}/audio-tracks/${id}/approve`, {
          version: 1,
          sha256: v1.sha256,
        })
      ).status,
    ).toBe(409);

    // a different trim → different file
    await editor.call('PATCH', `/v1/projects/${pid}/audio-tracks/${id}`, {
      startMs: 2500,
      endMs: 5000,
      version: 2,
    });
    await drain();
    expect((await track(id)).sha256).not.toBe(v1.sha256);
    expect(
      (
        await editor.call('PATCH', `/v1/projects/${pid}/audio-tracks/${id}`, {
          startMs: 0,
          endMs: 3000,
          version: 2,
        })
      ).status,
    ).toBe(409);
  });

  it('refuses drafts, kept-out memories, clips past the end, and non-editors', async () => {
    const { pid, eid, recording } = await book();
    const draft = await recording({ submitted: false });
    const kept = await recording({ excluded: true });
    const ok = await recording();
    const body = (assetId: string, endMs = 4000) => ({
      episodeId: eid,
      sourceAssetId: assetId,
      startMs: 0,
      endMs,
    });
    expect(
      (await editor.call('POST', `/v1/projects/${pid}/audio-tracks`, body(draft.assetId))).body!
        .error.code,
    ).toBe('unusable_recording');
    expect(
      (await editor.call('POST', `/v1/projects/${pid}/audio-tracks`, body(kept.assetId))).body!
        .error.code,
    ).toBe('unusable_recording');
    expect(
      (await editor.call('POST', `/v1/projects/${pid}/audio-tracks`, body(ok.assetId, 20_000)))
        .body!.error.code,
    ).toBe('beyond_recording');
    expect(
      (await editor.call('POST', `/v1/projects/${pid}/audio-tracks`, body(ok.assetId, 500))).status,
    ).toBe(400);
    expect(
      (await asha.call('POST', `/v1/projects/${pid}/audio-tracks`, body(ok.assetId))).status,
    ).toBe(403);
    const outsider = await h.user();
    expect(
      (await outsider.call('POST', `/v1/projects/${pid}/audio-tracks`, body(ok.assetId))).status,
    ).toBe(404);
  });
});
