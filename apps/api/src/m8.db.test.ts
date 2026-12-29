import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockTextModel, MockTranscriber } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { closePdfBrowser } from '../../worker/src/media/pdf';
import { createQueue, type JobRow } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { createHarness, newBook, type TestUser } from './test/harness';

const h = createHarness();
afterAll(async () => {
  await closePdfBrowser();
  await h.close();
});
const queue = createQueue(h.workerSql);
const ctx = () => ({
  workerId: 'w-m8',
  log: () => {},
  signal: new AbortController().signal,
  sql: h.workerSql,
  store: h.store,
  queue,
  transcriber: new MockTranscriber(),
  textModel: new MockTextModel(),
});
async function drain() {
  for (let i = 0; i < 10; i++)
    if (!(await runOnce({ ...ctx(), handlers, leaseSeconds: 120 }))) return;
}
const tmp = mkdtempSync(join(tmpdir(), 'sb-m8-'));
const jpeg = (w: number, h2: number, name: string) => {
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=teal:s=${w}x${h2}`,
    '-frames:v',
    '1',
    join(tmp, name),
  ]);
  return new Uint8Array(readFileSync(join(tmp, name)));
};

let organiser: TestUser, editor: TestUser;
beforeAll(async () => {
  [organiser, editor] = await Promise.all([h.user(), h.user()]);
});

async function bookWithChapters() {
  const pid = (await organiser.call('POST', '/v1/projects', newBook('Print book'))).body!
    .id as string;
  await h.sql`insert into public.project_members (project_id, user_id, role) values (${pid}, ${editor.id}, 'editor')`;
  await h.sql`update public.projects set status = 'CHAPTER_REVIEW', group_name = 'Block C', period_text = '2019–2023' where id = ${pid}`;
  const cid = randomUUID();
  await h.sql`insert into public.contributions (id, project_id, author_id, visibility, submitted_at) values (${cid}, ${pid}, ${organiser.id}, 'submitted', now())`;
  const photo = async (bytes: Uint8Array, w: number, ht: number) => {
    const key = `projects/${pid}/${randomUUID()}/original.jpg`;
    await h.store.put(key, bytes, 'image/jpeg');
    const [a] = await h.sql<{ id: string }[]>`
      insert into public.assets (project_id, contribution_id, uploaded_by, kind, storage_key, mime_type, width, height, sha256, status)
      values (${pid}, ${cid}, ${organiser.id}, 'photo', ${key}, 'image/jpeg', ${w}, ${ht}, ${'a'.repeat(64)}, 'ingested') returning id`;
    return a!.id;
  };
  const hi = await photo(jpeg(1600, 1200, 'hi.jpg'), 1600, 1200);
  const lo = await photo(jpeg(640, 480, 'lo.jpg'), 640, 480);
  const [o] = await h.sql<
    { id: string }[]
  >`insert into public.outlines (project_id, version, status) values (${pid}, 1, 'approved') returning id`;
  const revs: string[] = [];
  for (const [pos, title, photoId] of [
    [1, 'The kettle', hi],
    [2, 'Midnight maggi', lo],
  ] as const) {
    const [e] = await h.sql<
      { id: string }[]
    >`insert into public.episodes (outline_id, project_id, position, title) values (${o!.id}, ${pid}, ${pos}, ${title}) returning id`;
    await h.sql`insert into public.episode_items (episode_id, item_type, item_id) values (${e!.id}, 'photo', ${photoId})`;
    const passages = Array.from({ length: 4 }, (_, i) => ({
      id: `p${i}`,
      text: `${title} passage ${i + 1}. `.repeat(12).trim(),
      claimIds: ['c'],
      kind: 'narration',
    }));
    const [r] = await h.sql<{ id: string }[]>`
      insert into public.chapter_revisions (project_id, episode_id, version, title, passages, status) values (${pid}, ${e!.id}, 1, ${title}, ${h.sql.json(passages)}, 'in_review') returning id`;
    revs.push(r!.id);
  }
  return { pid, hi, lo, revs };
}

const pageCount = (pdf: Uint8Array) =>
  (
    Buffer.from(pdf)
      .toString('latin1')
      .match(/\/Type\s*\/Page[^s]/g) ?? []
  ).length;

describe('layout and proofs', () => {
  it('screen proof data comes from the approved outline with short-lived photo links', async () => {
    const { pid, hi } = await bookWithChapters();
    const r = await organiser.call('GET', `/v1/projects/${pid}/book`);
    expect(r.body).toMatchObject({
      themeId: 'classic',
      themeVersion: 1,
      unapprovedChapters: ['The kettle', 'Midnight maggi'],
    });
    const photo = r.body!.book.chapters[0].photos[0];
    expect(photo).toMatchObject({ assetId: hi, widthPx: 1600, heightPx: 1200 });
    expect(photo.src).toMatch(/X-Amz-Expires=300/);
    const outsider = await h.user();
    expect((await outsider.call('GET', `/v1/projects/${pid}/book`)).status).toBe(404);
  });

  it('print needs approved chapters and a decision on the low-resolution photo; the acceptance is recorded', async () => {
    const { pid, lo, revs } = await bookWithChapters();
    expect(
      (await editor.call('POST', `/v1/projects/${pid}/render/print`, {})).body!.error.code,
    ).toBe('chapters_unapproved');
    await h.sql`update public.chapter_revisions set status = 'approved' where id = any(${revs}::uuid[])`;
    expect((await editor.call('POST', `/v1/projects/${pid}/render/print`, {})).status).toBe(202);
    await drain();
    const [failed] =
      await h.sql`select status, error from public.jobs where project_id = ${pid} and operation = 'render.print'`;
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed!.error).toContain('1 photo(s) are too low-resolution');

    expect(
      (
        await organiser.call('POST', `/v1/projects/${pid}/photos/${lo}/decision`, {
          decision: 'accept',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await organiser.call('POST', `/v1/projects/${pid}/photos/${lo}/decision`, {
          decision: 'accept',
          note: 'The only photo of that night',
        })
      ).status,
    ).toBe(200);
    const [d] =
      await h.sql`select decision, note, decided_by from public.photo_decisions where asset_id = ${lo}`;
    expect(d).toEqual({
      decision: 'accept',
      note: 'The only photo of that night',
      decided_by: organiser.id,
    });

    expect((await editor.call('POST', `/v1/projects/${pid}/render/print`, {})).status).toBe(202);
    await drain();
    const [ok] =
      await h.sql`select status, output from public.jobs where project_id = ${pid} and operation = 'render.print' order by created_at desc limit 1`;
    expect(ok!.status).toBe('succeeded');
    expect(ok!.output.pages % 4).toBe(0);
    expect(ok!.output.acceptedLowRes).toBe(1);
    const [interior] =
      await h.sql`select storage_key, sha256 from public.assets where id = ${ok!.output.interior.assetId}`;
    const bytes = (await h.store.get(interior!.storage_key))!;
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    expect(pageCount(bytes)).toBe(ok!.output.pages);
  });

  it('rendering the same content twice gives byte-identical PDFs', async () => {
    const { pid, lo, revs } = await bookWithChapters();
    await h.sql`update public.chapter_revisions set status = 'approved' where id = any(${revs}::uuid[])`;
    await organiser.call('POST', `/v1/projects/${pid}/photos/${lo}/decision`, {
      decision: 'exclude',
    });
    const job = {
      id: randomUUID(),
      project_id: pid,
      operation: 'render.print',
      idempotency_key: 'x',
      input: {},
      status: 'running',
      attempts: 1,
      max_attempts: 3,
    } as JobRow;
    const a = (await handlers['render.print']!(job, ctx())).output as {
      interior: { sha256: string };
      cover: { sha256: string };
    };
    const b = (await handlers['render.print']!(job, ctx())).output as typeof a;
    expect(b.interior.sha256).toBe(a.interior.sha256);
    expect(b.cover.sha256).toBe(a.cover.sha256);
  });
});
