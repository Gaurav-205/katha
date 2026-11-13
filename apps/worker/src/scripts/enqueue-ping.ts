// Usage: pnpm job:ping [sleepMs]   Enqueues one system.ping job and prints its id.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { z } from 'zod';
import { parseEnv } from '@storybook/shared';
import { createQueue } from '../queue';

const env = parseEnv(z.object({ DATABASE_URL: z.string().url() }), process.env);
const sql = postgres(env.DATABASE_URL, { max: 1 });
const sleepMs = Number(process.argv[2] ?? 0);
const job = await createQueue(sql).enqueue({
  projectId: null,
  operation: 'system.ping',
  idempotencyKey: `system.ping:${randomUUID()}`,
  input: { sleepMs },
});
console.log(`enqueued system.ping ${job.id} (status ${job.status})`);
await sql.end();
