import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockTextModel, MockTranscriber } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { closePdfBrowser } from '../../worker/src/media/pdf';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { readyBook as makeReadyBook, mp3, sha } from './test/fixtures';
import { createHarness, type TestUser } from './test/harness';

const h = createHarness();
afterAll(async () => {
  await closePdfBrowser();
  await h.close();
});
const queue = createQueue(h.workerSql);
async function drain() {
  for (let i = 0; i < 10; i++) {
    if (
      !(await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql: h.workerSql,
        store: h.store,
        handlers,
        workerId: 'w-m9',
        leaseSeconds: 120,
        log: () => {},
      }))
    )
      return;
  }
}
const tmp = mkdtempSync(join(tmpdir(), 'sb-m9-'));

let organiser: TestUser, asha: TestUser, editor: TestUser, staff: TestUser;
beforeAll(async () => {
  [organiser, asha, editor, staff] = await Promise.all([
    h.user(),
    h.user(),
    h.user(),
    h.user({ staff: true }),
  ]);
});
const readyBook = () => makeReadyBook(h, { organiser, asha, editor });

async function approvedEdition(pid: string) {
  const cand = await editor.call('POST', `/v1/projects/${pid}/editions`, {});
  expect(cand.body!.blockers).toEqual([]);
  const ok = await organiser.call('POST', `/v1/projects/${pid}/editions/${cand.body!.id}/approve`, {
    version: cand.body!.version,
  });
  expect(ok.status).toBe(200);
  return cand.body!.id as string;
}
const editionStatus = async (id: string) =>
  (await h.sql`select status, invalidated_reason from public.editions where id = ${id}`)[0]!;

describe('edition freeze', () => {
  it('lists blockers and refuses approval while anything blocks; contributors cannot approve', async () => {
    const b = await readyBook();
    await h.sql`update public.consents set stale = true where target_id = ${b.tracks[1]!}`;
    await h.sql`update public.chapter_revisions set status = 'in_review' where episode_id = ${b.eps[0]!}`;
    const cand = await editor.call('POST', `/v1/projects/${b.pid}/editions`, {});
    expect(cand.body!.blockers.map((x: { kind: string }) => x.kind)).toEqual([
      'chapter_not_approved',
      'track_not_approved',
    ]);
    expect(
      (
        await asha.call('POST', `/v1/projects/${b.pid}/editions/${cand.body!.id}/approve`, {
          version: 1,
        })
      ).status,
    ).toBe(403);
    const r = await organiser.call(
      'POST',
      `/v1/projects/${b.pid}/editions/${cand.body!.id}/approve`,
      { version: 1 },
    );
    expect(r).toMatchObject({ status: 422, body: { error: { code: 'blocked' } } });
    expect(r.body!.error.details.blockers).toHaveLength(2);
  });

  it('approves, moves the book to APPROVED_EDITION, and exports a package that verifies', async () => {
    const b = await readyBook();
    const id = await approvedEdition(b.pid);
    expect((await h.sql`select status from public.projects where id = ${b.pid}`)[0]!.status).toBe(
      'APPROVED_EDITION',
    );
    expect(
      (await editor.call('POST', `/v1/projects/${b.pid}/editions/${id}/export`, {})).status,
    ).toBe(403);
    expect(
      (await staff.call('POST', `/v1/projects/${b.pid}/editions/${id}/export`, {})).status,
    ).toBe(202);
    await drain();
    const [e] = await h.sql`select manifest, export_asset_id from public.editions where id = ${id}`;
    expect(e!.manifest).toMatchObject({
      project: { id: b.pid, title: 'Edition book' },
      edition: { id, version: 1 },
      chapters: [
        { button: 1, title: 'The kettle' },
        { button: 2, title: 'Maggi' },
      ],
    });
    expect(
      e!.manifest.tracks.map(
        (t: { file: string; durationMs: number; sha256: string; speaker: string }) => [
          t.file,
          t.durationMs,
          t.sha256,
          typeof t.speaker,
        ],
      ),
    ).toEqual([
      ['tracks/01.mp3', 2000, sha(mp3), 'string'],
      ['tracks/02.mp3', 2000, sha(mp3), 'string'],
    ]);
    const [asset] =
      await h.sql`select storage_key from public.assets where id = ${e!.export_asset_id}`;
    const tarPath = join(tmp, `${id}.tar`);
    writeFileSync(tarPath, (await h.store.get(asset!.storage_key))!);
    const root = fileURLToPath(new URL('../../..', import.meta.url));
    const verify = spawnSync('node', ['scripts/verify-package.mjs', tarPath], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(verify.stdout).toContain('OK: every file matches its checksum.');
    expect(verify.status).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'sb-m9-x-'));
    execFileSync('tar', ['-xf', tarPath, '-C', dir]);
    expect(spawnSync('shasum', ['-a', '256', '-c', 'checksums.sha256'], { cwd: dir }).status).toBe(
      0,
    );
    expect(JSON.parse(readFileSync(join(dir, 'button-map.json'), 'utf8')).buttons).toHaveLength(2);
  });
});

describe('every source-changing endpoint invalidates the approved edition and export is refused', () => {
  const cases: [string, (b: Awaited<ReturnType<typeof readyBook>>) => Promise<number>][] = [
    [
      'contribution edit',
      async (b) => {
        await h.sql`update public.projects set status = 'FACT_REVIEW' where id = ${b.pid}`; // reopened for corrections
        const [c] = await h.sql`select version from public.contributions where id = ${b.cid}`;
        return (
          await asha.call('PATCH', `/v1/projects/${b.pid}/contributions/${b.cid}`, {
            bodyText: 'Meera borrowed my kettle.',
            version: c!.version,
          })
        ).status;
      },
    ],
    [
      'transcript correction',
      async (b) =>
        (
          await asha.call(
            'PATCH',
            `/v1/projects/${b.pid}/transcripts/${b.transcript}/segments/${b.seg}`,
            { text: 'We cooked maggi at midnight.', version: 1 },
          )
        ).status,
    ],
    [
      'claim edit',
      async (b) =>
        (
          await editor.call('PATCH', `/v1/projects/${b.pid}/claims/${b.c1}`, {
            statement: 'Meera borrowed the kettle.',
            version: 1,
          })
        ).status,
    ],
    [
      'chapter revision',
      async (b) =>
        (
          await editor.call('POST', `/v1/projects/${b.pid}/chapters/${b.eps[0]}/revisions`, {
            baseVersion: 1,
            title: 'The kettle',
            passages: [{ id: 'p1', text: 'Meera borrowed a kettle.', claimIds: [b.c1] }],
          })
        ).status,
    ],
    [
      'track trim',
      async (b) =>
        (
          await editor.call('PATCH', `/v1/projects/${b.pid}/audio-tracks/${b.tracks[0]}`, {
            startMs: 500,
            endMs: 2500,
            version: 1,
          })
        ).status,
    ],
    [
      'consent withdrawal',
      async (b) => {
        const [k] = await h.sql`select id from public.consents where target_id = ${b.tracks[1]!}`;
        return (await asha.call('POST', `/v1/projects/${b.pid}/consents/${k!.id}/withdraw`, {}))
          .status;
      },
    ],
    [
      'photo decision',
      async (b) =>
        (
          await organiser.call('POST', `/v1/projects/${b.pid}/photos/${b.photo}/decision`, {
            decision: 'smaller',
          })
        ).status,
    ],
    [
      'asset removal',
      async (b) => (await asha.call('DELETE', `/v1/projects/${b.pid}/assets/${b.photo}`)).status,
    ],
  ];
  for (const [name, change] of cases) {
    it(name, async () => {
      const b = await readyBook();
      const id = await approvedEdition(b.pid);
      expect(await change(b)).toBeLessThan(300);
      const s = await editionStatus(id);
      expect(s.status).toBe('invalidated');
      expect(s.invalidated_reason).toBeTruthy();
      const r = await staff.call('POST', `/v1/projects/${b.pid}/editions/${id}/export`, {});
      expect(r).toMatchObject({ status: 422, body: { error: { code: 'not_approved' } } });
      expect(r.body!.error.message).toContain('invalidated');
    });
  }
});
