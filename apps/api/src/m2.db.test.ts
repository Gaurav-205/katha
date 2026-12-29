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

/** Run the real worker until the queue is empty. */
async function drain() {
  for (let i = 0; i < 20; i++) {
    const did = await runOnce({
      queue,
      transcriber: new MockTranscriber(),
      textModel: new MockTextModel(),
      sql: h.workerSql,
      store: h.store,
      handlers,
      workerId: 'w-m2-test',
      leaseSeconds: 30,
      log: () => {},
    });
    if (!did) return;
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'sb-m2-'));
const ffmpeg = (args: string[], out: string) => {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, join(tmp, out)]);
  return new Uint8Array(readFileSync(join(tmp, out)));
};
const jpeg = ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=64x48', '-frames:v', '1'], 'photo.jpg');
const webm = ffmpeg(
  ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libopus'],
  'voice.webm',
);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

let organiser: TestUser, asha: TestUser, ravi: TestUser;
let pid: string;

beforeAll(async () => {
  [organiser, asha, ravi] = await Promise.all([h.user(), h.user(), h.user()]);
  pid = (await organiser.call('POST', '/v1/projects', newBook('M2 book'))).body!.id;
  for (const u of [asha, ravi]) {
    const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: u.email });
    await u.call('POST', '/v1/invitations/claim', { token: tokenFrom(inv.body!.link) });
  }
});

async function draft(u: TestUser, fields: Record<string, unknown> = {}) {
  const id = randomUUID();
  const res = await u.call('POST', `/v1/projects/${pid}/contributions`, { id, ...fields });
  expect(res.status).toBe(201);
  return id;
}

/** Full browser-style upload: request, PUT to the presigned URL, complete, run the worker. */
async function upload(
  u: TestUser,
  cid: string,
  kind: 'photo' | 'audio',
  bytes: Uint8Array,
  mimeType: string,
  claimedSha = sha(bytes),
) {
  const req = await u.call('POST', `/v1/projects/${pid}/uploads`, {
    contributionId: cid,
    kind,
    mimeType,
    byteSize: bytes.length,
  });
  expect(req.status).toBe(201);
  const put = await fetch(req.body!.upload.url, {
    method: 'PUT',
    body: bytes,
    headers: req.body!.upload.headers,
  });
  expect(put.status).toBe(200);
  expect(
    (
      await u.call('POST', `/v1/projects/${pid}/assets/${req.body!.assetId}/complete`, {
        sha256: claimedSha,
      })
    ).status,
  ).toBe(202);
  await drain();
  const [a] = await h.sql`select * from public.assets where id = ${req.body!.assetId}`;
  return a!;
}

describe('drafts are private until submitted', () => {
  it('another member cannot see a draft; after submit the organiser can', async () => {
    const cid = await draft(asha, { bodyText: 'The night the power went out in Block C.' });
    const seen = async (u: TestUser) =>
      (await u.client.from('contributions').select('id').eq('id', cid)).data!.length;
    expect(await seen(asha)).toBe(1);
    expect(await seen(organiser)).toBe(0);
    expect(await seen(ravi)).toBe(0);

    const sub = await asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, {
      version: 1,
    });
    expect(sub.body).toMatchObject({ visibility: 'submitted', version: 2 });
    expect(await seen(organiser)).toBe(1);
  });

  it('others cannot edit or submit your memory (404)', async () => {
    const cid = await draft(asha);
    expect(
      (
        await ravi.call('PATCH', `/v1/projects/${pid}/contributions/${cid}`, {
          bodyText: 'x',
          version: 1,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await organiser.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, {
          version: 1,
        })
      ).status,
    ).toBe(404);
  });
});

describe('autosave and submit rules', () => {
  it('a retried create returns the same draft', async () => {
    const id = randomUUID();
    const a = await asha.call('POST', `/v1/projects/${pid}/contributions`, { id });
    const b = await asha.call('POST', `/v1/projects/${pid}/contributions`, { id });
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(
      (await h.sql`select count(*)::int as n from public.contributions where id = ${id}`)[0]!.n,
    ).toBe(1);
    expect((await ravi.call('POST', `/v1/projects/${pid}/contributions`, { id })).status).toBe(404);
  });

  it('stale autosave returns 409; context accepts "I don\'t remember"', async () => {
    const cid = await draft(asha);
    const ok = await asha.call('PATCH', `/v1/projects/${pid}/contributions/${cid}`, {
      bodyText: 'tab one',
      context: { when: 'dont_remember', who: 'Ravi' },
      version: 1,
    });
    expect(ok.body).toMatchObject({ version: 2 });
    const stale = await asha.call('PATCH', `/v1/projects/${pid}/contributions/${cid}`, {
      bodyText: 'tab two',
      version: 1,
    });
    expect(stale).toMatchObject({ status: 409, body: { error: { code: 'version_conflict' } } });
    const [row] =
      await h.sql`select body_text, context from public.contributions where id = ${cid}`;
    expect(row).toMatchObject({
      body_text: 'tab one',
      context: { when: 'dont_remember', who: 'Ravi' },
    });
  });

  it('an empty memory cannot be submitted', async () => {
    const cid = await draft(asha);
    expect(
      await asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version: 1 }),
    ).toMatchObject({
      status: 422,
      body: { error: { code: 'empty_memory' } },
    });
  });

  it('editing after submit is allowed and invalidates approvals that used it', async () => {
    const cid = await draft(asha, { bodyText: 'v1' });
    await asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version: 1 });
    await h.sql`insert into public.editions (project_id, version, status, theme_id, theme_version, print_spec, snapshot)
      values (${pid}, 1, 'approved', 'classic', 1, '{}', ${h.sql.json({ refs: [{ type: 'contribution', id: cid, version: 2 }] })})`;
    expect(
      (
        await asha.call('PATCH', `/v1/projects/${pid}/contributions/${cid}`, {
          bodyText: 'v2',
          version: 2,
        })
      ).status,
    ).toBe(200);
    const [e] = await h.sql`select status from public.editions where project_id = ${pid}`;
    expect(e!.status).toBe('invalidated');
  });
});

describe('uploads', () => {
  it('a photo is verified, sized, previewed, and only visible to the right people', async () => {
    const cid = await draft(asha);
    const a = await upload(asha, cid, 'photo', jpeg, 'image/jpeg');
    expect(a).toMatchObject({
      status: 'ingested',
      width: 64,
      height: 48,
      mime_type: 'image/jpeg',
      sha256: sha(jpeg),
    });
    const [preview] =
      await h.sql`select mime_type, status from public.assets where derived_from = ${a.id}`;
    expect(preview).toMatchObject({ mime_type: 'image/webp', status: 'ingested' });

    const own = await asha.call('GET', `/v1/projects/${pid}/assets/${a.id}/url`);
    expect(own.body!.preview).toBeTruthy();
    expect(new Uint8Array(await (await fetch(own.body!.original)).arrayBuffer())).toEqual(jpeg);
    expect((await organiser.call('GET', `/v1/projects/${pid}/assets/${a.id}/url`)).status).toBe(
      404,
    );

    await asha.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version: 1 });
    expect((await organiser.call('GET', `/v1/projects/${pid}/assets/${a.id}/url`)).status).toBe(
      200,
    );
    const outsider = await h.user();
    expect((await outsider.call('GET', `/v1/projects/${pid}/assets/${a.id}/url`)).status).toBe(404);
  });

  it('a browser voice recording is accepted with its duration', async () => {
    const cid = await draft(asha);
    const a = await upload(asha, cid, 'audio', webm, 'audio/webm;codecs=opus');
    expect(a.status).toBe('ingested');
    expect(a.mime_type).toBe('audio/webm');
    expect(Math.abs(a.duration_ms - 2000)).toBeLessThan(200);
  });

  it('oversize files are refused before upload with a clear message', async () => {
    const cid = await draft(asha);
    const res = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
      contributionId: cid,
      kind: 'photo',
      mimeType: 'image/jpeg',
      byteSize: 30 * 1024 * 1024,
    });
    expect(res.status).toBe(400);
    expect(res.body!.error.details[0].message).toBe('Photos can be up to 25 MB.');
  });

  it('a file whose real type is wrong is rejected', async () => {
    const cid = await draft(asha);
    const a = await upload(
      asha,
      cid,
      'photo',
      new TextEncoder().encode('not really a jpeg, just text'),
      'image/jpeg',
    );
    expect(a).toMatchObject({ status: 'rejected', rejection_reason: 'wrong_type' });
    const audioAsPhoto = await upload(asha, cid, 'photo', webm, 'image/jpeg');
    expect(audioAsPhoto.rejection_reason).toBe('wrong_type');
  });

  it('a checksum mismatch is rejected', async () => {
    const cid = await draft(asha);
    const a = await upload(asha, cid, 'photo', jpeg, 'image/jpeg', 'f'.repeat(64));
    expect(a).toMatchObject({ status: 'rejected', rejection_reason: 'checksum_mismatch' });
  });

  it('the storage refuses bytes of a different size than was signed', async () => {
    const cid = await draft(asha);
    const req = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
      contributionId: cid,
      kind: 'photo',
      mimeType: 'image/jpeg',
      byteSize: jpeg.length,
    });
    const put = await fetch(req.body!.upload.url, {
      method: 'PUT',
      body: new Uint8Array(jpeg.length + 10),
      headers: req.body!.upload.headers,
    });
    expect(put.ok).toBe(false);
  });

  it('an interrupted upload is retried on the same asset: no orphan contribution or asset', async () => {
    const cid = await draft(asha);
    const req = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
      contributionId: cid,
      kind: 'photo',
      mimeType: 'image/jpeg',
      byteSize: jpeg.length,
    });
    const aid = req.body!.assetId;
    // "Interrupted": nothing arrived. Completing now is rejected only if the client lies; instead it asks for a fresh link.
    const again = await asha.call('POST', `/v1/projects/${pid}/assets/${aid}/upload-url`, {});
    expect(again.status).toBe(200);
    expect(
      (
        await fetch(again.body!.upload.url, {
          method: 'PUT',
          body: jpeg,
          headers: again.body!.upload.headers,
        })
      ).status,
    ).toBe(200);
    await asha.call('POST', `/v1/projects/${pid}/assets/${aid}/complete`, { sha256: sha(jpeg) });
    await drain();
    const originals =
      await h.sql`select status from public.assets where contribution_id = ${cid} and derived_from is null`;
    expect(originals.map((r) => r.status)).toEqual(['ingested']);
    expect(
      (
        await h.sql`select count(*)::int as n from public.contributions where author_id = ${asha.id} and id = ${cid}`
      )[0]!.n,
    ).toBe(1);
  });

  it('nobody else can request, retry, complete or remove your uploads', async () => {
    const cid = await draft(asha);
    expect(
      (
        await ravi.call('POST', `/v1/projects/${pid}/uploads`, {
          contributionId: cid,
          kind: 'photo',
          mimeType: 'image/jpeg',
          byteSize: 10,
        })
      ).status,
    ).toBe(404);
    const req = await asha.call('POST', `/v1/projects/${pid}/uploads`, {
      contributionId: cid,
      kind: 'photo',
      mimeType: 'image/jpeg',
      byteSize: jpeg.length,
    });
    const aid = req.body!.assetId;
    expect(
      (await ravi.call('POST', `/v1/projects/${pid}/assets/${aid}/upload-url`, {})).status,
    ).toBe(404);
    expect(
      (await ravi.call('POST', `/v1/projects/${pid}/assets/${aid}/complete`, { sha256: sha(jpeg) }))
        .status,
    ).toBe(404);
    expect((await ravi.call('DELETE', `/v1/projects/${pid}/assets/${aid}`)).status).toBe(404);
  });

  it('removing a recording marks it deleted and hides it, original bytes kept', async () => {
    const cid = await draft(asha);
    const a = await upload(asha, cid, 'audio', webm, 'audio/webm');
    expect((await asha.call('DELETE', `/v1/projects/${pid}/assets/${a.id}`)).status).toBe(200);
    expect((await asha.call('GET', `/v1/projects/${pid}/assets/${a.id}/url`)).status).toBe(404);
    expect(await h.store.head(a.storage_key)).not.toBeNull();
  });
});

it('M2 writes are audited', async () => {
  for (const action of [
    'contribution.created',
    'contribution.updated',
    'contribution.submitted',
    'asset.upload_requested',
    'asset.upload_completed',
    'asset.deleted',
  ]) {
    const [r] =
      await h.sql`select count(*)::int as n from public.audit_events where action = ${action} and project_id = ${pid}`;
    expect(r!.n, action).toBeGreaterThan(0);
  }
});
