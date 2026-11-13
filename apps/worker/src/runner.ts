import type { Sql } from 'postgres';
import type { ObjectStore, TextModel, Transcriber } from '@storybook/shared';
import type { Queue } from './queue';
import { PermanentJobError, type JobHandler } from './handlers';

export interface RunnerOptions {
  queue: Queue;
  sql: Sql;
  store: ObjectStore;
  transcriber: Transcriber;
  textModel: TextModel;
  handlers: Record<string, JobHandler>;
  workerId: string;
  leaseSeconds: number;
  log?: (line: string) => void;
}

/**
 * Claims and runs one job. Returns true if a job was found (so the loop can go again at once).
 * shortcut: one job at a time; WORKER_*_CONCURRENCY is unused until media/AI jobs exist (M2+).
 */
export async function runOnce(opts: RunnerOptions): Promise<boolean> {
  const { queue, workerId, leaseSeconds } = opts;
  const log = opts.log ?? console.log;

  const swept = await queue.failExhausted();
  if (swept > 0) log(`swept ${swept} exhausted job(s)`);

  const job = await queue.claim(workerId, leaseSeconds, Object.keys(opts.handlers));
  if (!job) return false;
  log(`claimed ${job.id} ${job.operation} attempt ${job.attempts}/${job.max_attempts}`);

  const lease = new AbortController();
  const beat = setInterval(
    () => {
      queue
        .heartbeat(job.id, workerId, leaseSeconds)
        .then((ok) => {
          if (!ok) lease.abort();
        })
        .catch((e: unknown) => log(`heartbeat error ${job.id}: ${String(e)}`));
    },
    Math.max(1000, (leaseSeconds * 1000) / 3),
  );

  try {
    const handler = opts.handlers[job.operation];
    if (!handler) throw new PermanentJobError(`no handler for ${job.operation}`);
    const result = await handler(job, {
      workerId,
      log,
      signal: lease.signal,
      sql: opts.sql,
      store: opts.store,
      queue,
      transcriber: opts.transcriber,
      textModel: opts.textModel,
    });
    const ok = await queue.complete(job.id, workerId, result.output, result);
    log(ok ? `succeeded ${job.id}` : `lost lease before completing ${job.id}; result discarded`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const status = await queue.fail(job.id, workerId, message, !(e instanceof PermanentJobError));
    log(`failed ${job.id} -> ${status ?? 'lease lost'}: ${message}`);
  } finally {
    clearInterval(beat);
  }
  return true;
}
