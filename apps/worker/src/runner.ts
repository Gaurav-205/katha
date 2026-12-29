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
  /** Most one book may spend on AI in 24 hours; over it, AI jobs wait. Unset = no cap. */
  aiDailyCapMicros?: number;
  log?: (line: string) => void;
}

const CLEAN_UP = ['asset.delete', 'project.delete'];

const AI_OPERATIONS = [
  'transcribe',
  'extract.claims',
  'outline.propose',
  'chapter.draft',
  'chapter.check',
];

/** True when this book already spent its AI allowance for the last 24 hours. */
async function overAiBudget(opts: RunnerOptions, projectId: string | null, operation: string) {
  if (!opts.aiDailyCapMicros || !projectId || !AI_OPERATIONS.includes(operation)) return false;
  const [r] = await opts.sql<{ spent: string }[]>`
    select coalesce(sum(cost_micros), 0) as spent from public.jobs
     where project_id = ${projectId} and finished_at > now() - interval '24 hours'`;
  return Number(r!.spent) >= opts.aiDailyCapMicros;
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

  // Someone may be waiting for the others; clean-up only runs when nothing else is due.
  const operations = Object.keys(opts.handlers);
  const cleanUp = operations.filter((o) => CLEAN_UP.includes(o));
  const rest = operations.filter((o) => !CLEAN_UP.includes(o));
  const job =
    (await queue.claim(workerId, leaseSeconds, rest)) ??
    (cleanUp.length ? await queue.claim(workerId, leaseSeconds, cleanUp) : null);
  if (!job) return false;
  log(`claimed ${job.id} ${job.operation} attempt ${job.attempts}/${job.max_attempts}`);

  if (await overAiBudget(opts, job.project_id, job.operation)) {
    log(`SECURITY_ALERT ai_budget project=${job.project_id} job=${job.id}`);
    await queue.defer(job.id, workerId, 3600, 'daily AI budget reached');
    return true;
  }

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
