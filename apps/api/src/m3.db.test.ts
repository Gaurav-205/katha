import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockTextModel, MockTranscriber } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { toSpeechFlac } from '../../worker/src/media/ffmpeg';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { createHarness, newBook, tokenFrom, type TestUser } from './test/harness';

const h = createHarness();
afterAll(() => h.close());
const queue = createQueue(h.workerSql);
const transcriber = new MockTranscriber();
const run = (workerId = 'w-m3') =>
  runOnce({
    queue,
    transcriber,
    textModel: new MockTextModel(),
    sql: h.workerSql,
    store: h.store,
    handlers,
    workerId,
    leaseSeconds: 30,
    log: () => {},
  });
async function drain() {
  for (let i = 0; i < 20 && (await run()); i++);
}

const tmp = mkdtempSync(join(tmpdir(), 'sb-m3-'));
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=300:duration=9',
  '-c:a',
  'libopus',
  join(tmp, 'v.webm'),
]);
const voice = new Uint8Array(readFileSync(join(tmp, 'v.webm')));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

let organiser: TestUser, asha: TestUser, ravi: TestUser, editor: TestUser;
let pid: string;

beforeAll(async () => {
  [organiser, asha, ravi, editor] = await Promise.all([
    h.user(),
    h.user(),
    h.user(),
    h.user({ staff: true }),
  ]);
  pid = (await organiser.call('POST', '/v1/projects', newBook('M3 book'))).body!.id;
  for (const u of [asha, ravi]) {
    const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: u.email });
    await u.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  }
  await organiser.call('POST', `/v1/projects/${pid}/people`, { displayName: 'Arjun' });
});

/** Asha records a memory; the worker verifies, transcodes and transcribes it. */
async function recordedMemory() {
  const cid = randomUUID();
  await asha.call('POST', `/v1/projects/${pid}/contributions`, {
    id: cid,
    bodyText: 'see recording',
  });
  const req = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
    contributionId: cid,
    kind: 'audio',
    mimeType: 'audio/webm',
    byteSize: voice.length,
  });
  await fetch(req.body!.upload.url, {
    method: 'PUT',
    body: voice,
    headers: req.body!.upload.headers,
  });
  await asha.call('POST', `/v1/projects/${pid}/assets/${req.body!.assetId}/complete`, {
    sha256: sha(voice),
  });
  await drain();
  const [t] = await h.sql`select * from public.transcripts where asset_id = ${req.body!.assetId}`;
  const segs =
    await h.sql`select * from public.transcript_segments where transcript_id = ${t!.id} order by idx`;
  return { cid, assetId: req.body!.assetId as string, t: t!, segs };
}

describe('transcription', () => {
  it('a recording gets a speech copy and one transcript whose segments cover the recording', async () => {
    const { assetId, t, segs } = await recordedMemory();
    const [speech] =
      await h.sql`select mime_type, duration_ms from public.assets where derived_from = ${assetId} and kind = 'audio'`;
    expect(speech!.mime_type).toBe('audio/flac');
    expect(t).toMatchObject({
      provider: 'mock',
      model: 'mock-transcriber-1',
      language: 'en',
      speaker_confirmed_at: null,
    });
    expect(segs.map((s) => [s.start_ms, s.end_ms])).toEqual([
      [0, 4000],
      [4000, 8000],
      [8000, speech!.duration_ms],
    ]);
    expect(Math.abs(speech!.duration_ms - 9000)).toBeLessThan(100);
    // project names are sent as hints; the uncertain word is marked for the speaker
    expect(segs[0]!.text).toContain('[?Arjun?]');
    expect(segs[0]!.original_text).not.toContain('[?');
    const [job] =
      await h.sql`select provider, model from public.jobs where operation = 'transcribe' and input->>'assetId' = ${assetId}`;
    expect(job).toEqual({ provider: 'mock', model: 'mock-transcriber-1' });
  });

  it('the speech copy is deterministic (same bytes for the same input)', async () => {
    expect(sha(await toSpeechFlac(voice))).toBe(sha(await toSpeechFlac(voice)));
  });

  it('re-running, racing, or restarting mid-job still leaves exactly one transcript', async () => {
    const { assetId } = await recordedMemory();
    const job = {
      id: randomUUID(),
      project_id: pid,
      operation: 'transcribe',
      idempotency_key: 'x',
      input: { assetId },
      status: 'running' as const,
      attempts: 1,
      max_attempts: 3,
    };
    const ctx = {
      workerId: 'w',
      log: () => {},
      signal: new AbortController().signal,
      sql: h.workerSql,
      store: h.store,
      queue,
      transcriber: new MockTranscriber(50),
      textModel: new MockTextModel(),
    };
    await h.sql`delete from public.transcripts where asset_id = ${assetId}`;
    await Promise.all([
      handlers.transcribe!(job, ctx),
      handlers.transcribe!(job, ctx),
      handlers.transcribe!(job, ctx),
    ]);
    await handlers.transcribe!(job, ctx);
    const rows = await h.sql`select id from public.transcripts where asset_id = ${assetId}`;
    expect(rows).toHaveLength(1);
    expect(
      (
        await h.sql`select count(*)::int as n from public.transcript_segments where transcript_id = ${rows[0]!.id}`
      )[0]!.n,
    ).toBe(3);
  });

  it('worker dies after writing the transcript but before completing: the retry finds it and finishes', async () => {
    const { assetId } = await recordedMemory();
    await h.sql`delete from public.transcripts where asset_id = ${assetId}`;
    await h.sql`update public.jobs set status = 'queued', attempts = 0, run_after = now(), output = null where operation = 'transcribe' and input->>'assetId' = ${assetId}`;
    const claimed = await queue.claim('w-dead', 1, ['transcribe']);
    expect(claimed?.input.assetId).toBe(assetId);
    // the dead worker got as far as saving the transcript
    await handlers.transcribe!(claimed!, {
      workerId: 'w-dead',
      log: () => {},
      signal: new AbortController().signal,
      sql: h.workerSql,
      store: h.store,
      queue,
      transcriber,
      textModel: new MockTextModel(),
    });
    await new Promise((r) => setTimeout(r, 1300));
    expect(await run('w-rescue')).toBe(true);
    const [j] = await h.sql`select status, attempts from public.jobs where id = ${claimed!.id}`;
    expect(j).toEqual({ status: 'succeeded', attempts: 2 });
    expect(await h.sql`select id from public.transcripts where asset_id = ${assetId}`).toHaveLength(
      1,
    );
  });
});

describe('corrections', () => {
  it('the speaker corrects text only; the original stays; history is kept; stale saves get 409', async () => {
    const { t, segs } = await recordedMemory();
    const s = segs[1]!;
    const url = `/v1/projects/${pid}/transcripts/${t.id}/segments/${s.id}`;
    const ok = await asha.call('PATCH', url, {
      text: 'We took the night bus to Lonavala.',
      version: 1,
    });
    expect(ok.body).toMatchObject({ version: 2, text: 'We took the night bus to Lonavala.' });
    const [row] =
      await h.sql`select original_text, text, start_ms, end_ms, corrected_by from public.transcript_segments where id = ${s.id}`;
    expect(row).toMatchObject({
      original_text: s.original_text,
      start_ms: s.start_ms,
      end_ms: s.end_ms,
      corrected_by: asha.id,
    });
    expect((await asha.call('PATCH', url, { text: 'other tab', version: 1 })).status).toBe(409);
    await asha.call('PATCH', url, {
      text: 'We took the night bus to Lonavala in June.',
      version: 2,
    });
    const history = (
      await asha.client
        .from('transcript_segment_edits')
        .select('version, previous_text, text')
        .eq('segment_id', s.id)
        .order('version')
    ).data!;
    expect(history.map((e) => e.version)).toEqual([2, 3]);
    expect(history[0]!.previous_text).toBe(s.text);
  });

  it('drafts: nobody else sees the transcript; after submit others read it but only the speaker or an editor may correct', async () => {
    const { cid, t, segs } = await recordedMemory();
    const url = `/v1/projects/${pid}/transcripts/${t.id}/segments/${segs[0]!.id}`;
    expect(
      (await organiser.client.from('transcript_segments').select('id').eq('transcript_id', t.id))
        .data,
    ).toEqual([]);
    expect((await ravi.call('PATCH', url, { text: 'x', version: 1 })).status).toBe(404);

    await asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version: 1 });
    expect(
      (await ravi.client.from('transcript_segments').select('id').eq('transcript_id', t.id)).data,
    ).toHaveLength(3);
    expect((await ravi.call('PATCH', url, { text: 'x', version: 1 })).status).toBe(403);
    expect((await organiser.call('PATCH', url, { text: 'x', version: 1 })).status).toBe(403);
    expect(
      (
        await editor.call('PATCH', url, {
          text: 'Mock transcript, part 1 of 3, about Arjun.',
          version: 1,
        })
      ).status,
    ).toBe(200);
  });

  it('only the speaker confirms; any later correction asks for confirmation again', async () => {
    const { t, segs } = await recordedMemory();
    expect(
      (await ravi.call('POST', `/v1/projects/${pid}/transcripts/${t.id}/confirm`, {})).status,
    ).toBe(404);
    expect(
      (await asha.call('POST', `/v1/projects/${pid}/transcripts/${t.id}/confirm`, {})).status,
    ).toBe(200);
    expect(
      (await h.sql`select speaker_confirmed_at from public.transcripts where id = ${t.id}`)[0]!
        .speaker_confirmed_at,
    ).not.toBeNull();
    await asha.call('PATCH', `/v1/projects/${pid}/transcripts/${t.id}/segments/${segs[0]!.id}`, {
      text: 'About Arjun.',
      version: 1,
    });
    expect(
      (await h.sql`select speaker_confirmed_at from public.transcripts where id = ${t.id}`)[0]!
        .speaker_confirmed_at,
    ).toBeNull();
  });

  it('outsiders get 404 and corrections are audited', async () => {
    const { t, segs } = await recordedMemory();
    const outsider = await h.user();
    expect(
      (
        await outsider.call(
          'PATCH',
          `/v1/projects/${pid}/transcripts/${t.id}/segments/${segs[0]!.id}`,
          { text: 'x', version: 1 },
        )
      ).status,
    ).toBe(404);
    for (const action of ['transcript.segment_corrected', 'transcript.confirmed']) {
      expect(
        (
          await h.sql`select count(*)::int as n from public.audit_events where action = ${action} and project_id = ${pid}`
        )[0]!.n,
      ).toBeGreaterThan(0);
    }
  });
});
