import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { handlers, PermanentJobError } from './handlers';
import { MemoryObjectStore, MockTextModel, MockTranscriber } from '@storybook/shared';
import { createQueue } from './queue';
import { runOnce } from './runner';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55322/postgres';
const sql = postgres(DATABASE_URL, { max: 2 });
const queue = createQueue(sql);
const quiet = () => {};
const store = new MemoryObjectStore();
// Only ping: other test files may leave unrelated jobs queued in the shared database.
const pingOnly = { 'system.ping': handlers['system.ping']! };
afterAll(() => sql.end());

const ping = (input: Record<string, unknown> = {}) =>
  queue.enqueue({
    projectId: null,
    operation: 'system.ping',
    idempotencyKey: `test:${randomUUID()}`,
    input,
  });
const jobStatus = async (id: string) =>
  (
    await sql<{ status: string; lease_owner: string | null; attempts: number }[]>`
    select status, lease_owner, attempts from public.jobs where id = ${id}`
  )[0]!;

beforeEach(async () => {
  await sql`delete from public.jobs where operation = 'system.ping'`;
});

describe('worker queue loop', () => {
  it('runs system.ping to succeeded', async () => {
    const job = await ping();
    expect(
      await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql,
        store,
        handlers: pingOnly,
        workerId: 'w-test',
        leaseSeconds: 30,
        log: quiet,
      }),
    ).toBe(true);
    expect((await jobStatus(job.id)).status).toBe('succeeded');
    expect(
      await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql,
        store,
        handlers: pingOnly,
        workerId: 'w-test',
        leaseSeconds: 30,
        log: quiet,
      }),
    ).toBe(false);
  });

  it('retries ordinary errors and fails permanent ones at once', async () => {
    const retryable = await ping();
    const flaky = {
      'system.ping': async () => {
        throw new Error('provider timeout');
      },
    };
    await runOnce({
      queue,
      transcriber: new MockTranscriber(),
      textModel: new MockTextModel(),
      sql,
      store,
      handlers: flaky,
      workerId: 'w',
      leaseSeconds: 30,
      log: quiet,
    });
    expect(await jobStatus(retryable.id)).toMatchObject({ status: 'queued', attempts: 1 });

    await sql`delete from public.jobs where id = ${retryable.id}`;
    const permanent = await ping();
    const broken = {
      'system.ping': async () => {
        throw new PermanentJobError('bad input');
      },
    };
    await runOnce({
      queue,
      transcriber: new MockTranscriber(),
      textModel: new MockTextModel(),
      sql,
      store,
      handlers: broken,
      workerId: 'w',
      leaseSeconds: 30,
      log: quiet,
    });
    expect(await jobStatus(permanent.id)).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('a job whose worker died is finished by another worker after the lease expires', async () => {
    const job = await ping();
    // "dead" worker claims with a 1 s lease and never heartbeats or completes.
    const claimed = await queue.claim('w-dead', 1, ['system.ping']);
    expect(claimed?.id).toBe(job.id);
    expect(
      await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql,
        store,
        handlers: pingOnly,
        workerId: 'w-live',
        leaseSeconds: 30,
        log: quiet,
      }),
    ).toBe(false);
    await new Promise((r) => setTimeout(r, 1500));
    expect(
      await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql,
        store,
        handlers: pingOnly,
        workerId: 'w-live',
        leaseSeconds: 30,
        log: quiet,
      }),
    ).toBe(true);
    expect(await jobStatus(job.id)).toMatchObject({ status: 'succeeded', attempts: 2 });
    expect(await queue.complete(job.id, 'w-dead', {})).toBe(false);
  });

  it('killing a real worker process mid-job: a second worker finishes it', async () => {
    const job = await ping({ sleepMs: 20_000 });
    const cwd = fileURLToPath(new URL('..', import.meta.url));
    const child = spawn('pnpm', ['exec', 'tsx', 'src/index.ts'], {
      cwd,
      env: {
        ...process.env,
        DATABASE_URL,
        WORKER_ID: 'w-killed',
        WORKER_LEASE_SECONDS: '5',
        WORKER_POLL_MS: '100',
      },
      stdio: 'ignore',
      detached: true,
    });
    try {
      for (let i = 0; i < 100 && (await jobStatus(job.id)).status !== 'running'; i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(await jobStatus(job.id)).toMatchObject({ status: 'running', lease_owner: 'w-killed' });
    } finally {
      process.kill(-child.pid!, 'SIGKILL');
    }
    await sql`update public.jobs set input = '{}'::jsonb where id = ${job.id}`; // make the retry fast
    for (let i = 0; i < 80; i++) {
      if (
        await runOnce({
          queue,
          transcriber: new MockTranscriber(),
          textModel: new MockTextModel(),
          sql,
          store,
          handlers: pingOnly,
          workerId: 'w-rescue',
          leaseSeconds: 30,
          log: quiet,
        })
      )
        break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(await jobStatus(job.id)).toMatchObject({ status: 'succeeded', attempts: 2 });
  });
});
