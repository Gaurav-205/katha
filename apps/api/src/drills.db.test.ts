import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MockTextModel,
  MockTranscriber,
  type ObjectStore,
  type Transcriber,
} from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { createHarness, newBook, tokenFrom, type TestUser } from './test/harness';

// M11 failure drills: no accepted contribution is lost when parts of the system fail.
const h = createHarness();
afterAll(() => h.close());
const queue = createQueue(h.workerSql);
const run = (opts: { transcriber?: Transcriber; store?: ObjectStore } = {}) =>
  runOnce({
    queue,
    sql: h.workerSql,
    store: opts.store ?? h.store,
    transcriber: opts.transcriber ?? new MockTranscriber(),
    textModel: new MockTextModel(),
    handlers,
    workerId: 'w-drill',
    leaseSeconds: 30,
    log: () => {},
  });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tmp = mkdtempSync(join(tmpdir(), 'sb-drill-'));
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=200:duration=3',
  '-c:a',
  'libopus',
  join(tmp, 'v.webm'),
]);
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'color=c=red:s=320x240',
  '-frames:v',
  '1',
  join(tmp, 'p.jpg'),
]);
const voice = new Uint8Array(readFileSync(join(tmp, 'v.webm')));
const photo = new Uint8Array(readFileSync(join(tmp, 'p.jpg')));

let organiser: TestUser, asha: TestUser, pid: string;
beforeAll(async () => {
  [organiser, asha] = await Promise.all([h.user(), h.user()]);
  pid = (await organiser.call('POST', '/v1/projects', newBook('Drills'))).body!.id;
  const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, {
    email: asha.email,
  });
  await asha.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
});

async function memoryWith(bytes: Uint8Array, kind: 'photo' | 'audio', mime: string) {
  const cid = randomUUID();
  await asha.call('POST', `/v1/projects/${pid}/contributions`, {
    id: cid,
    bodyText: 'A memory that must survive.',
  });
  const req = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
    contributionId: cid,
    kind,
    mimeType: mime,
    byteSize: bytes.length,
  });
  await fetch(req.body!.upload.url, {
    method: 'PUT',
    body: bytes,
    headers: req.body!.upload.headers,
  });
  await asha.call('POST', `/v1/projects/${pid}/assets/${req.body!.assetId}/complete`, {
    sha256: sha(bytes),
  });
  return { cid, assetId: req.body!.assetId as string };
}
const contribution = async (cid: string) =>
  (
    await h.sql`select body_text, visibility, version from public.contributions where id = ${cid}`
  )[0]!;
const makeDue = () =>
  h.sql`update public.jobs set run_after = now() where status = 'queued' and project_id = ${pid}`;

describe('failure drills', () => {
  it('transcription provider timeout: retried later, then succeeds; the memory and recording are intact', async () => {
    const { cid, assetId } = await memoryWith(voice, 'audio', 'audio/webm');
    let calls = 0;
    const flaky: Transcriber = {
      id: 'mock/mock-transcriber-1',
      transcribe: async (r) => {
        if (++calls === 1) throw new Error('provider timeout');
        return new MockTranscriber().transcribe(r);
      },
    };
    for (let i = 0; i < 5; i++) await run({ transcriber: flaky });
    const [j] =
      await h.sql`select status, attempts, error from public.jobs where operation = 'transcribe' and input->>'assetId' = ${assetId}`;
    expect(j).toMatchObject({ status: 'queued', attempts: 1, error: 'provider timeout' });
    await makeDue();
    for (let i = 0; i < 3; i++) await run({ transcriber: flaky });
    expect(
      (
        await h.sql`select count(*)::int as n from public.transcripts where asset_id = ${assetId}`
      )[0]!.n,
    ).toBe(1);
    expect((await contribution(cid)).body_text).toBe('A memory that must survive.');
    expect((await h.sql`select status from public.assets where id = ${assetId}`)[0]!.status).toBe(
      'ingested',
    );
  });

  it('storage failing during a job (quota): the job retries, the accepted original stays', async () => {
    const { assetId } = await memoryWith(photo, 'photo', 'image/jpeg');
    await run(); // verify succeeds, queues the preview
    const full: ObjectStore = {
      ...h.store,
      presignPut: h.store.presignPut.bind(h.store),
      presignGet: h.store.presignGet.bind(h.store),
      head: h.store.head.bind(h.store),
      get: h.store.get.bind(h.store),
      delete: h.store.delete.bind(h.store),
      put: async () => {
        throw new Error('QuotaExceeded: storage full');
      },
    };
    await run({ store: full });
    const [j] =
      await h.sql`select status, error from public.jobs where operation = 'asset.preview' and input->>'assetId' = ${assetId}`;
    expect(j).toMatchObject({ status: 'queued', error: 'QuotaExceeded: storage full' });
    expect((await h.sql`select status from public.assets where id = ${assetId}`)[0]!.status).toBe(
      'ingested',
    );
    await makeDue();
    await run();
    expect(
      (
        await h.sql`select count(*)::int as n from public.assets where derived_from = ${assetId}`
      )[0]!.n,
    ).toBe(1);
  });

  it('upload refused by storage mid-way: the memory stays, the same asset can be retried', async () => {
    const cid = randomUUID();
    await asha.call('POST', `/v1/projects/${pid}/contributions`, { id: cid, bodyText: 'Keep me.' });
    const req = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
      contributionId: cid,
      kind: 'photo',
      mimeType: 'image/jpeg',
      byteSize: photo.length,
    });
    const cut = await fetch(req.body!.upload.url, {
      method: 'PUT',
      body: photo.slice(0, 100),
      headers: req.body!.upload.headers,
    });
    expect(cut.ok).toBe(false);
    expect((await contribution(cid)).body_text).toBe('Keep me.');
    const again = await asha.call(
      'POST',
      `/v1/projects/${pid}/assets/${req.body!.assetId}/upload-url`,
      {},
    );
    expect(
      (
        await fetch(again.body!.upload.url, {
          method: 'PUT',
          body: photo,
          headers: again.body!.upload.headers,
        })
      ).ok,
    ).toBe(true);
  });

  it('duplicate submission (double tap): submitted once, nothing lost', async () => {
    const cid = randomUUID();
    await asha.call('POST', `/v1/projects/${pid}/contributions`, {
      id: cid,
      bodyText: 'Double tap.',
    });
    const [a, b] = await Promise.all([
      asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version: 1 }),
      asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version: 1 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await contribution(cid)).toMatchObject({
      body_text: 'Double tap.',
      visibility: 'submitted',
      version: 2,
    });
    expect(
      (
        await h.sql`select count(*)::int as n from public.audit_events where target_id = ${cid} and action = 'contribution.submitted'`
      )[0]!.n,
    ).toBe(1);
  });
});
