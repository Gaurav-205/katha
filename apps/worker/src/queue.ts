import type { Sql } from 'postgres';
import type { JobStatus } from '@storybook/shared';

export interface JobRow {
  id: string;
  project_id: string | null;
  operation: string;
  idempotency_key: string;
  input: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
}

/** Thin typed wrappers over the SQL queue functions in the init migration. */
export function createQueue(sql: Sql) {
  return {
    async enqueue(args: {
      projectId: string | null;
      operation: string;
      idempotencyKey: string;
      input: Record<string, unknown>;
      creditCost?: number;
      maxAttempts?: number;
    }): Promise<JobRow> {
      const [row] = await sql<JobRow[]>`
        select * from public.enqueue_job(${args.projectId}, ${args.operation}, ${args.idempotencyKey},
          ${sql.json(args.input as never)}, ${args.creditCost ?? 0}, null, ${args.maxAttempts ?? 3})`;
      if (!row) throw new Error('enqueue_job returned nothing');
      return row;
    },

    async claim(
      worker: string,
      leaseSeconds: number,
      operations: string[],
    ): Promise<JobRow | null> {
      const rows = await sql<JobRow[]>`
        select * from public.claim_next_job(${worker}, ${leaseSeconds}, ${operations}::text[])`;
      return rows[0] ?? null;
    },

    async heartbeat(jobId: string, worker: string, leaseSeconds: number): Promise<boolean> {
      const [r] = await sql<{ ok: boolean }[]>`
        select public.heartbeat_job(${jobId}, ${worker}, ${leaseSeconds}) as ok`;
      return r?.ok === true;
    },

    async complete(
      jobId: string,
      worker: string,
      output: unknown,
      meta: { provider?: string; model?: string; costMicros?: number } = {},
    ): Promise<boolean> {
      const [r] = await sql<{ ok: boolean }[]>`
        select public.complete_job(${jobId}, ${worker}, ${sql.json(output as never)},
          ${meta.provider ?? null}, ${meta.model ?? null}, ${meta.costMicros ?? 0}) as ok`;
      return r?.ok === true;
    },

    async fail(
      jobId: string,
      worker: string,
      error: string,
      retryable: boolean,
    ): Promise<JobStatus | null> {
      const [r] = await sql<{ status: JobStatus | null }[]>`
        select public.fail_job(${jobId}, ${worker}, ${error}, ${retryable}) as status`;
      return r?.status ?? null;
    },

    /** Put a claimed job back for later without using up an attempt. */
    async defer(jobId: string, worker: string, seconds: number, reason: string): Promise<boolean> {
      const [r] = await sql<{ ok: boolean }[]>`
        select public.defer_job(${jobId}, ${worker}, ${seconds}, ${reason}) as ok`;
      return r?.ok === true;
    },

    async failExhausted(): Promise<number> {
      const [r] = await sql<{ n: number }[]>`select public.fail_exhausted_jobs() as n`;
      return r?.n ?? 0;
    },
  };
}

export type Queue = ReturnType<typeof createQueue>;
